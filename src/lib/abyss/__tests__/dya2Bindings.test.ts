import {
  translateDya2Binding as translate,
  type Dya2Behavior,
} from "../dya2Bindings";

// Keep local IDs unrelated, including ID 0 on the source.
const aliases = [
  "kp",
  "none",
  "factory",
  "trans",
  "mo",
  "lt",
  "mt",
  "rmacro",
  "td",
  "rtd",
  "mkp",
  "sl",
  "gresc",
  "nxt_win",
  "prv_win",
  "rip_ldpi",
  "rip_hdpi",
  "bootloader",
  "out_tog",
  "df_nxt",
  "btselclr",
  "led_bat",
  "led_link",
  "led_layer",
];
const target = aliases.map((alias, i) => ({
  localId: i + 1,
  alias,
  displayName: "",
}));
const source = (alias: string, displayName = ""): Dya2Behavior[] => [
  { localId: 0, alias, displayName },
];
const binding = (param1 = 0, param2 = 0) => ({ behaviorId: 0, param1, param2 });
const expected = (alias: string, a = 0, b = 0) => ({
  behaviorId: target.find((entry) => entry.alias === alias)!.localId,
  param1: a,
  param2: b,
});

it.each<[string, number, number]>([
  ["kp", 0x70004, 0],
  ["kp", 0x87070004, 0],
  ["kp", 0xc00e9, 0],
  ["mt", 0x700e2, 0x70091],
  ["mt", 0x700e6, 0x70090],
  ["lt", 11, 0x03070004],
  ["mo", 5, 0],
  ["sl", 7, 0],
  ...[1, 2, 4, 8, 16].map((mask): [string, number, number] => ["mkp", mask, 0]),
  ["rtd", 0, 0],
  ["rmacro", 3, 0],
  ["nxt_win", 0, 0],
  ["prv_win", 0, 0],
  ["df_nxt", 0, 0],
  ["gresc", 0, 0],
  ["bootloader", 0, 0],
  ["none", 0, 0],
  ["trans", 0, 0],
  ["rip_hdpi", 0, 0],
  ["rip_ldpi", 0, 0],
])("preserves &%s %i %i by destination meaning", (alias, a, b) => {
  expect(translate(binding(a, b), source(alias), target)).toEqual(
    expected(alias, a, b),
  );
});

it.each<[string, string, number, number, string, number]>([
  ["animtrig", "Animation trigger", 0, 0, "led_bat", 0],
  ["animtrig", "Animation trigger", 0, 1, "led_link", 0],
  ["animtrig", "Animation trigger", 0, 2, "led_layer", 0],
  ["out", "Output Selection", 0, 0, "out_tog", 0],
  ["studio_unlock", "Studio Unlock", 0, 0, "none", 0],
  ["rip_amka", "Keep temporary layer", 0, 0, "mo", 6],
  ["nxt_win", "Next Window", 0, 0, "nxt_win", 0],
  ["prv_win", "Previous Window", 0, 0, "prv_win", 0],
  ["df_nxt", "Default Layer Next with LED", 0, 0, "df_nxt", 0],
  ...[0, 1, 2, 3].map(
    (slot): [string, string, number, number, string, number] => [
      "btselclr",
      "BT Sel-Clear",
      slot,
      slot,
      "btselclr",
      slot,
    ],
  ),
])(
  "converts &%s (%s) %i %i from fast and ordinary RPC",
  (alias, display, a, b, output, value) => {
    for (const name of [alias, ""]) {
      expect(translate(binding(a, b), source(name, display), target)).toEqual(
        expected(output, value),
      );
    }
  },
);

it("uses the DYA OS single-argument BLE slot on a second transfer", () => {
  const ble = expected("btselclr", 3);
  expect(translate(ble, target, target)).toEqual(ble);
});

it("resolves ordinary destination metadata and empty reserved bindings", () => {
  expect(
    translate(
      { ...binding(), behaviorId: -1 },
      [],
      [{ localId: 77, displayName: "Transparent" }],
    ),
  ).toEqual({ ...binding(), behaviorId: 77 });
});

it("remaps allocated references without retargeting unrelated slots", () => {
  const slots = { dances: new Map([[42, 2]]), macros: new Map([[12, 0]]) };
  expect(translate(binding(42), source("rtd"), target, slots)).toEqual(
    expected("rtd", 2),
  );
  expect(translate(binding(12), source("rmacro"), target, slots)).toEqual(
    expected("rmacro", 0),
  );
  expect(translate(binding(), source("rtd"), target, slots)).toEqual(
    expected("rtd"),
  );
  expect(() => translate(binding(2), source("rtd"), target, slots)).toThrow(
    /conflicts/,
  );
});

it.each<[string, number, number]>([
  ["kp", 0x070000, 0],
  ["kp", 0x010700e0, 0],
  ["kp", 0x010c00e9, 0],
  ["kp", 0x70004, 1],
  ["kp", -1, 0],
  ["kp", 0x100070004, 0],
  ["mo", 12, 0],
  ["mt", 0x70004, 0x70005],
  ["mkp", 3, 0],
  ["animtrig", 1, 0],
  ["animtrig", 0, 3],
  ["btselclr", 1, 2],
  ["out", 1, 0],
  ["rmacro", 4, 0],
  ["rtd", 65535, 0],
  ["rtd", 1.5, 0],
  ["unknown", 0, 0],
  ["factory", 0, 0],
])("rejects unrepresentable &%s %i %i before any writes", (alias, a, b) => {
  expect(() => translate(binding(a, b), source(alias), target)).toThrow();
});

it("rejects missing, ambiguous or unrelated definitions", () => {
  const src = source("none");
  expect(() => translate(binding(), [], target)).toThrow();
  expect(() => translate(binding(), src.concat(src), target)).toThrow();
  expect(() => translate(binding(), src, [])).toThrow();
  expect(() => translate(binding(), src, target.concat(target))).toThrow();
  expect(() =>
    translate(binding(), source("other", "Bootloader"), target),
  ).toThrow();
});
