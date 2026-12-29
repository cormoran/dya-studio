// Local IDs belong to the firmware image. Keep the original HID words and
// resolve the destination ID by the DYA2 behavior's meaning before writing.
export type Dya2Binding = {
  behaviorId: number;
  param1: number;
  param2: number;
};
export type Dya2Behavior = {
  localId: number;
  alias?: string;
  displayName: string;
};

type Remap = {
  dances: ReadonlyMap<number, number>;
  macros: ReadonlyMap<number, number>;
};

// The regular Studio RPC only exposes display names. Fast keymap also gives
// us the devicetree label, which is authoritative when available.
const labels = new Map<string, string>([
  ["Key Press", "kp"],
  ["None", "none"],
  ["Transparent", "trans"],
  ["Momentary Layer", "mo"],
  ["Sticky Layer", "sl"],
  ["Mod-Tap", "mt"],
  ["Layer-Tap", "lt"],
  ["Mouse Key Press", "mkp"],
  ["Grave/Escape", "gresc"],
  ["Bootloader", "bootloader"],
  ["Runtime Macro", "rmacro"],
  ["Runtime Tap Dance", "rtd"],
  ["Runtime Tapdance", "rtd"],
  ["Tap Dance", "td"],
  ["Next Window", "nxt_win"],
  ["Previous Window", "prv_win"],
  ["Next Win", "nxt_win"],
  ["Prev Win", "prv_win"],
  ["0.5x Speed Mouse", "rip_ldpi"],
  ["1.5x Speed Mouse", "rip_hdpi"],
  ["Low DPI", "rip_ldpi"],
  ["High DPI", "rip_hdpi"],
  ["Keep temporary layer", "rip_amka"],
  ["Output Selection", "out"],
  ["USB/BLE", "out_tog"],
  ["BT Sel-Clear", "btselclr"],
  ["BT Sel/Clr", "btselclr"],
  ["Default Layer Next with LED", "df_nxt"],
  ["Next OS", "df_nxt"],
  ["Animation trigger", "animtrig"],
  ["Battery", "led_bat"],
  ["Link LED", "led_link"],
  ["Layer LED", "led_layer"],
  ["Studio Unlock", "studio_unlock"],
]);

function label(behavior: Dya2Behavior) {
  return behavior.alias || labels.get(behavior.displayName);
}

function uint(value: number, max = 0xffffffff) {
  return Number.isInteger(value) && value >= 0 && value <= max;
}

function keyboard(word: number) {
  const usage = word & 0xffff;
  return (
    ((word >>> 16) & 255) === 7 &&
    usage >= 4 &&
    usage <= (word >>> 24 ? 0xdf : 0xe7)
  );
}

function resolveSlot(id: number, mapping?: ReadonlyMap<number, number>) {
  // An unconfigured RTD slot (including the factory slot 0) is a valid
  // reference as long as no other entry has been moved onto that ID.
  if (!mapping || mapping.has(id)) return mapping?.get(id) ?? id;
  if ([...mapping.values()].includes(id)) {
    throw new Error(`DYA2 slot ${id} conflicts with a reassigned entry.`);
  }
  return id;
}

export function translateDya2Binding(
  binding: Dya2Binding,
  source: readonly Dya2Behavior[],
  target: readonly Dya2Behavior[],
  remap?: Remap,
): Dya2Binding {
  const { behaviorId, param1: a, param2: b } = binding;
  const to = (alias: string, param1 = 0, param2 = 0): Dya2Binding => {
    const matches = target.filter((entry) => label(entry) === alias);
    if (matches.length !== 1 || !uint(matches[0].localId, 0x7fffffff)) {
      throw new Error(
        `DYA2 destination behavior &${alias} is missing or ambiguous.`,
      );
    }
    return { behaviorId: matches[0].localId, param1, param2 };
  };
  if (behaviorId === -1 && a === 0 && b === 0) return to("trans");
  const found = source.filter((entry) => entry.localId === behaviorId);
  if (found.length !== 1 || !uint(behaviorId, 0x7fffffff)) {
    throw new Error(`Unknown or ambiguous DYA2 behavior ID ${behaviorId}.`);
  }
  const alias = label(found[0]);
  if (!uint(a) || !uint(b)) throw new Error("Invalid DYA2 binding parameters.");
  switch (alias) {
    case "kp":
      if (!b && (keyboard(a) || (a > 0xc0000 && a <= 0xcffff)))
        return to(alias, a);
      break;
    case "mt":
      if (a >= 0x700e0 && a <= 0x700e7 && keyboard(b)) return to(alias, a, b);
      break;
    case "lt":
      if (a < 12 && keyboard(b)) return to(alias, a, b);
      break;
    case "mo":
    case "sl":
      if (a < 12 && !b) return to(alias, a);
      break;
    case "mkp":
      if ([1, 2, 4, 8, 16].includes(a) && !b) return to(alias, a);
      break;
    case "btselclr": {
      // ZMK has two profile arguments (hold and tap). DYA OS has one.
      const native =
        found[0].displayName === "BT Sel/Clr" ||
        source.some((entry) => label(entry) === "out_tog");
      if (a < 4 && b === (native ? 0 : a)) return to(alias, a);
      break;
    }
    case "out":
      if (!a && !b) return to("out_tog"); // OUT_TOG
      break;
    case "animtrig":
      if (!a && b < 3) return to(["led_bat", "led_link", "led_layer"][b]);
      break;
    case "rip_amka":
      if (!a && !b) return to("mo", 6); // DYA2 Mouse
      break;
    case "studio_unlock":
      // The destination enforces the physical two-key unlock gesture.
      if (!a && !b) return to("none");
      break;
    case "rmacro":
    case "rtd": {
      const macro = alias === "rmacro";
      const id = resolveSlot(a, macro ? remap?.macros : remap?.dances);
      if (!b && uint(id, macro ? 3 : 65534)) return to(alias, id);
      break;
    }
    case "td":
      if (a <= 0x700e7 && b <= 0x700e7 && keyboard(a) && keyboard(b))
        return to(alias, a, b);
      break;
    case "none":
    case "trans":
    case "gresc":
    case "bootloader":
    case "nxt_win":
    case "prv_win":
    case "rip_ldpi":
    case "rip_hdpi":
    case "df_nxt":
    case "out_tog":
    case "led_bat":
    case "led_link":
    case "led_layer":
      if (!a && !b) return to(alias);
      break;
  }
  throw new Error(
    `Unsupported DYA2 binding ${alias ?? found[0].displayName} (${a}, ${b}).`,
  );
}
