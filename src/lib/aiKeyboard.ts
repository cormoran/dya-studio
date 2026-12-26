import { getRuntimeMacroEncodedSize } from "./runtimeMacroCodec";
import { inertiaFields } from "./inputInertia";
import { WriteMode } from "../proto/zmk/runtime_input_processor/runtime_input_processor";
import type { UseRuntimeInputProcessorReturn } from "../hooks/useRuntimeInputProcessor";
import type { BehaviorBinding, UseKeymapReturn } from "../hooks/useKeymap";
import type { UseRuntimeComboReturn } from "../hooks/useRuntimeCombo";
import type {
  UseRuntimeMacroReturn,
  MacroStep,
} from "../hooks/useRuntimeMacro";
import type { RuntimeTapDance } from "../hooks/useRuntimeTapDance";
import { formatBehaviorBinding, getBehaviorMetadata } from "./behaviorMetadata";
import {
  ALL_KEYCODES,
  getKeycodeByName,
  getKeycodeDisplayName,
  combineWithModifiers,
  MODIFIER_FLAGS,
  MOUSE_KEYCODES,
  MOUSE_MOVEMENTS,
  MOUSE_SCROLLS,
} from "./keycodes";
import { TAP_DANCE_ACTIONS } from "./runtimeTapDance";
import {
  comboToDraft,
  createDraft,
  validateCombo,
} from "../components/macroCombo/comboUtils";

// The mounted editor owns the authoritative RAM view, including unsaved edits.
// Only the operations below can be invoked by a model response.
export interface AiKeyboard {
  encoders?: import("../components/SensorRotationConfig").EncoderEditor | null;
  input?: UseRuntimeInputProcessorReturn;
  keymap: UseKeymapReturn;
  selectedLayerIndex: number;
  hasUnsavedChanges: boolean;
  selectLayer: (index: number) => void;
  saveKeymap: () => Promise<boolean>;
  discardKeymap: () => Promise<boolean>;
  macro: UseRuntimeMacroReturn;
  combo: UseRuntimeComboReturn;
  dance: RuntimeTapDance;
  busy: boolean;
  editing: boolean;
}

function check(valid: unknown): asserts valid {
  if (!valid) throw Error();
}
function integer(n: unknown, min = 0, max = 65535) {
  check(typeof n === "number" && Number.isInteger(n) && n >= min && n <= max);
  return n;
}
function name(value: unknown, max: number) {
  check(
    typeof value === "string" &&
      value.trim() &&
      new TextEncoder().encode(value).length <= max &&
      !value.includes("\0"),
  );
  return value;
}
function code(text: string) {
  const parts = text.toUpperCase().split("+");
  const key = parts.pop()!;
  const kc =
    getKeycodeByName(key) ??
    ALL_KEYCODES.find((k) => k.displayName.toUpperCase() === key);
  check(kc);
  let flags = 0;
  for (const part of parts) {
    const flag = MODIFIER_FLAGS.find(
      (f) => f.shortLabel === part || f.label.toUpperCase() === part,
    );
    check(flag);
    flags |= flag.value;
  }
  return combineWithModifiers(kc.code, flags) >>> 0;
}

const parameterless = ["TRANS", "NONE", "CW", "KR", "BOOT"];

function behaviors(k: AiKeyboard) {
  const map = new Map<string, number>();
  for (const [id, b] of k.keymap.behaviors) {
    const alias = getBehaviorMetadata(b.displayName)?.shortCode;
    if (!alias) continue;
    const tag =
      alias === "▽" ? "TRANS" : alias === "✕" ? "NONE" : alias.toUpperCase();
    if (
      [
        "KP",
        "KT",
        "SK",
        "MT",
        "MO",
        "TG",
        "TO",
        "LT",
        "SL",
        ...parameterless,
        "MKP",
        "MMV",
        "MSC",
        "MACRO",
        "TD",
      ].includes(tag)
    )
      map.set(tag, id);
  }
  return map;
}

export function binding(
  k: AiKeyboard,
  value: unknown,
  target: "key" | "other" = "other",
): BehaviorBinding {
  check(typeof value === "string");
  const words = value.trim().toUpperCase().split(/\s+/);
  if (words.length === 1 && !parameterless.includes(words[0]))
    words.unshift("KP");
  const tag = words.shift()!;
  check(tag !== "BOOT" || target === "key");
  const behaviorId = behaviors(k).get(tag);
  check(behaviorId !== undefined);
  let param1 = 0,
    param2 = 0;
  if (["KP", "KT", "SK", "MT"].includes(tag))
    param1 = code(words.shift() ?? "");
  if (["MO", "TG", "TO", "SL", "LT", "MACRO", "TD"].includes(tag)) {
    const raw = words.shift();
    check(raw && /^\d+$/.test(raw));
    param1 = integer(Number(raw));
    check(
      tag === "MACRO"
        ? k.macro.macros.some((m) => m.slot === param1)
        : tag === "TD"
          ? k.dance.entries.some((e) => e.index === param1)
          : !!k.keymap.keymap?.layers[param1],
    );
  }
  if (tag === "MMV" || tag === "MSC") {
    const direction = words.shift();
    const preset = (tag === "MMV" ? MOUSE_MOVEMENTS : MOUSE_SCROLLS).find(
      (m) => m.label.split(" ")[1].toUpperCase() === direction,
    );
    check(preset);
    param1 = preset.value;
  }
  if (tag === "MKP") {
    const mouse = MOUSE_KEYCODES.find((m) => m.shortLabel === words[0]);
    check(mouse);
    param1 = mouse.value;
    words.shift();
  }
  if (tag === "LT" || tag === "MT") param2 = code(words.shift() ?? "");
  check(!words.length);
  return { behaviorId, param1, param2 };
}

export function label(k: AiKeyboard, b?: BehaviorBinding) {
  return b
    ? formatBehaviorBinding(b, k.keymap.behaviors.get(b.behaviorId) ?? null, {
        shortFormat: true,
      })
    : "";
}

export function keyboardCatalog(k: AiKeyboard) {
  const { keymap, combo, macro, dance } = k;
  if (!keymap.isFullyLoaded || !keymap.keymap) return;
  return {
    inertia: k.input?.processors
      .filter((p) => p.inertia)
      .map(({ id, name, inertia }) => ({ id, name, ...inertia })),
    selectedLayer: k.selectedLayerIndex,
    physicalLayouts: keymap.physicalLayouts?.layouts.map((l) => l.name),
    activeLayout: keymap.physicalLayouts?.activeLayoutIndex,
    canResetKey: keymap.isFastKeymapAvailable,
    encoders: k.encoders?.sensors.map((sensor) => ({
      ...sensor,
      layers: keymap.keymap!.layers.map((layer) => {
        const row = k.encoders!.read(sensor.index, layer.id);
        const cw = row?.cwBinding,
          ccw = row?.ccwBinding;
        return {
          cw: cw ? [label(k, cw), cw.tapMs] : null,
          ccw: ccw ? [label(k, ccw), ccw.tapMs] : null,
        };
      }),
    })),
    layers: keymap.keymap.layers.map((l, index) => ({
      index,
      name: l.name,
      id: l.id,
      keys: l.bindings.map((b, pos) => [pos, label(k, b)]),
    })),
    positions: keymap.physicalLayouts?.layouts[
      keymap.physicalLayouts.activeLayoutIndex
    ]?.keys.map(({ x, y }) => [x, y]),
    freeLayers: keymap.removedLayerIds?.length ?? keymap.availableLayers,
    removedLayerIds: keymap.removedLayerIds,
    hasUnsavedChanges: k.hasUnsavedChanges,
    bindings: [...behaviors(k).keys()],
    combo: combo.globalSettings
      ? {
          ...combo.globalSettings,
          entries: combo.combos.map(({ behavior, ...c }) => ({
            ...c,
            binding: label(k, behavior),
          })),
        }
      : undefined,
    macro: macro.globalSettings
      ? {
          tapMs: macro.globalSettings.tapMs,
          entries: macro.macros.map(({ slot, name }) => ({ slot, name })),
        }
      : undefined,
    tapdance: dance.globalSettings
      ? {
          intervalMs: dance.intervalMs,
          entries: dance.entries.map((e) => ({
            index: e.index,
            name: e.name,
            actions: TAP_DANCE_ACTIONS.map((field) =>
              label(k, e.config?.[field]),
            ),
          })),
        }
      : undefined,
  };
}

// Exact two-key requests can be resolved without a model round trip.
export function localSwap(request: string, layer: number) {
  const text = request
    .normalize("NFKC")
    .trim()
    .replace(/[。.!！]$/, "");
  const match =
    /^([a-z0-9]+)\s*(?:キー)?と\s*([a-z0-9]+)\s*(?:キー)?を\s*(?:入れ替え|入れ換え|交換し)て(?:ください)?$/i.exec(
      text,
    ) ?? /^swap (\w+) (?:and|with) (\w+)$/i.exec(text);
  if (!match || match[1].length > 256 || match[2].length > 256) return;
  return {
    message: "",
    changes: [],
    edits: [["swap", layer, match[1], match[2]]],
  };
}

export class KeyTargetError extends Error {}
function resolvePosition(k: AiKeyboard, layerIndex: number, value: unknown) {
  const layer = k.keymap.keymap?.layers[layerIndex];
  check(layer);
  if (typeof value !== "string")
    return integer(value, 0, layer.bindings.length - 1);
  const target = value.toLowerCase().replace(/^kp /, "");
  const key = getKeycodeByName(target)?.displayName.toLowerCase() ?? target;
  const matches = layer.bindings.flatMap((v, i) => {
    const alias = getBehaviorMetadata(
      k.keymap.behaviors.get(v.behaviorId)?.displayName ?? "",
    )?.shortCode;
    const tap =
      alias === "LT" || alias === "MT"
        ? getKeycodeDisplayName(v.param2).toLowerCase()
        : null;
    const display = label(k, v).toLowerCase();
    return display === target || display === key || tap === key ? [i] : [];
  });
  if (matches.length !== 1) throw new KeyTargetError();
  return matches[0];
}

type Catalog = NonNullable<ReturnType<typeof keyboardCatalog>>;
export type Write = {
  confirm?: boolean;
  confirmationDetails?: string;
  description: string;
  run: () => Promise<boolean>;
  // Advance only the fields implied by this confirmed write. Never copy a
  // fresh editor snapshot: it could include unrelated concurrent edits.
  project: (view: {
    keyboard?: Catalog | null;
    inertia?: Catalog["inertia"];
    processors?: import("./aiDevice").ProcessorState[];
    connection?: import("./aiDevice").ConnectionState;
  }) => void;
};
export function keyboardWrites(
  k: AiKeyboard | undefined,
  edits: unknown,
  signal: AbortSignal,
) {
  const writes: Write[] = [];
  if (edits === undefined) return writes;
  check(Array.isArray(edits) && edits.length <= 32);
  if (!edits.length) return writes;
  check(k && k.keymap.isFullyLoaded && k.keymap.keymap);
  const { keymap, combo, macro, dance } = k;
  const layers = k.keymap.keymap.layers;
  const touched = new Set<string>();
  function reserve(id: string) {
    check(!touched.has(id));
    touched.add(id);
  }
  function add(
    id: string,
    description: string,
    run: Write["run"],
    project: Write["project"],
  ) {
    reserve(id);
    writes.push({ description, run, project });
  }
  for (const edit of edits) {
    check(Array.isArray(edit));
    const [op, a, b, c] = edit;
    const timed = (
      min: number,
      max: number,
      set: (v: number, persist: boolean) => Promise<boolean>,
      update: (catalog: Catalog, value: number) => void,
    ) => {
      check(edit.length === 2);
      const n = integer(a, min, max);
      add(
        op,
        `${op} → ${n} ms`,
        () => set(n, false),
        (view) => update(view.keyboard!, n),
      );
    };
    switch (op) {
      case "persistInertia":
      case "inertia": {
        const input = k.input;
        const processor = input?.processors.find((p) => p.id === a);
        check(input && processor?.inertia && edit.length === 4);
        const field = inertiaFields.find((f) => f.key === b);
        if (b === "inertiaEnabled") check(typeof c === "boolean");
        else {
          check(field);
          integer(c, field.min, field.max);
        }
        add(
          op + a + ":" + b,
          `${processor.name} ${b} → ${c}`,
          async () => {
            await input.setInertia(
              a,
              b,
              c,
              op === "persistInertia"
                ? WriteMode.WRITE_MODE_PERSIST
                : WriteMode.WRITE_MODE_MEMORY,
            );
            return true;
          },
          (view) => {
            const entry = view.inertia?.find((p) => p.id === a);
            if (entry) Object.assign(entry, { [b]: c });
          },
        );
        if (op === "persistInertia") writes[writes.length - 1].confirm = true;
        break;
      }
      case "encoder": {
        const enc = k.encoders;
        const sensor = enc?.sensors.find((s) => s.index === a);
        const layer = layers[integer(b)];
        check(
          enc &&
            sensor &&
            !enc.busy &&
            layer &&
            (c === "cw" || c === "ccw") &&
            edit.length === 6,
        );
        const key = c === "cw" ? "cwBinding" : "ccwBinding";
        const old = enc.read(a, layer.id)?.[key];
        const next = edit[4] === null ? old : binding(k, edit[4]);
        check(next && (edit[4] !== null || edit[5] !== null));
        const tapMs = edit[5] === null ? old?.tapMs || 5 : integer(edit[5], 1);
        reserve(op + ":" + a + ":" + b + ":" + c);
        writes.push({
          confirm: true,
          description:
            sensor.name +
            " / " +
            layer.name +
            " " +
            c +
            " → " +
            label(k, next) +
            " " +
            tapMs +
            "ms",
          run: () => enc.write(a, layer.id, key, { ...next, tapMs }),
          project: ({ keyboard }) => {
            keyboard!.encoders!.find((s) => s.index === a)!.layers[b][
              c === "cw" ? "cw" : "ccw"
            ] = [label(k, next), tapMs];
          },
        });
        break;
      }
      case "physicalLayout": {
        const layout = keymap.physicalLayouts?.layouts[integer(a)];
        check(layout && edits.length === 1 && edit.length === 2);
        writes.push({
          confirm: true,
          description: "Layout → " + layout.name,
          run: () => keymap.setActiveLayout(a),
          project: ({ keyboard }) => {
            keyboard!.activeLayout = a;
          },
        });
        break;
      }
      case "revertKey":
      case "defaultKey": {
        const layer = layers[integer(a)];
        check(layer && edit.length === 3);
        const pos = resolvePosition(k, a, b);
        const original = op === "revertKey";
        const target = original
          ? keymap.getOriginalBinding(layer.id, pos)
          : keymap.getDefaultBinding(layer.id, pos);
        check(
          target &&
            (original
              ? keymap.isBindingOriginalKnown(layer.id, pos)
              : keymap.isFastKeymapAvailable),
        );
        add(
          layer.id + ":" + pos,
          layer.name + " [" + pos + "] → " + label(k, target),
          () => keymap.setBinding(layer.id, pos, target),
          () => {},
        );
        break;
      }
      case "deleteMacro":
      case "deleteCombo":
      case "deleteTapdance": {
        check(edit.length === 2 && edits.length === 1);
        const index = integer(a);
        const m = macro.macros.find((m) => m.slot === index);
        const item =
          op === "deleteMacro"
            ? m
            : op === "deleteCombo"
              ? combo.combos.find((e) => e.index === index)
              : dance.entries.find((e) => e.index === index);
        check(item);
        writes.push({
          confirm: true,
          description: op + " [" + index + "] " + item.name,
          run: () =>
            op === "deleteMacro"
              ? macro.deleteMacro(m!.name)
              : op === "deleteCombo"
                ? combo.deleteCombo(index, false)
                : dance.remove(index),
          project: ({ keyboard }) => {
            if (op === "deleteMacro")
              keyboard!.macro!.entries = keyboard!.macro!.entries.filter(
                (m) => m.slot !== index,
              );
            else if (op === "deleteCombo")
              keyboard!.combo!.entries = keyboard!.combo!.entries.filter(
                (e) => e.index !== index,
              );
            else
              keyboard!.tapdance!.entries = keyboard!.tapdance!.entries.filter(
                (e) => e.index !== index,
              );
          },
        });
        break;
      }
      case "copy": {
        check(edit.length === 5);
        const from = integer(a),
          to = integer(c);
        const source = resolvePosition(k, from, b),
          target = resolvePosition(k, to, edit[4]);
        const next = layers[from].bindings[source];
        const dest = layers[to];
        add(
          `${dest.id}:${target}`,
          `${dest.name || to} [${target}] ${label(k, dest.bindings[target])} → ${label(k, next)}`,
          () => keymap.setBinding(dest.id, target, next),
          (view) => {
            view.keyboard!.layers[to].keys[target][1] = label(k, next);
          },
        );
        break;
      }
      case "swap":
      case "bind": {
        check(edit.length === 4);
        const layer = layers[integer(a)];
        check(layer);
        const position = (v: unknown) => resolvePosition(k, a, v);
        const i = position(b),
          before = layer.bindings[i];
        const key = `${layer.id}:${i}`;
        const prefix = `${layer.name || a} [${i}] ${label(k, before)}`;
        if (op === "bind") {
          const next = binding(k, c, "key");
          add(
            key,
            `${prefix} → ${label(k, next)}`,
            () => keymap.setBinding(layer.id, i, next),
            (view) => {
              view.keyboard!.layers[a].keys[i][1] = label(k, next);
            },
          );
        } else {
          const j = position(c),
            other = layer.bindings[j];
          reserve(`${layer.id}:${j}`);
          add(
            key,
            `${prefix} ↔ [${j}] ${label(k, other)}`,
            async () => {
              if (!(await keymap.setBinding(layer.id, i, other))) return false;
              signal.throwIfAborted();
              if (await keymap.setBinding(layer.id, j, before)) return true;
              signal.throwIfAborted();
              // Restore just the first position. Never discard unrelated unsaved edits.
              await keymap.setBinding(layer.id, i, before);
              return false;
            },
            (view) => {
              const keys = view.keyboard!.layers[a].keys;
              keys[i][1] = label(k, other);
              keys[j][1] = label(k, before);
            },
          );
        }
        break;
      }
      case "swapLayers": {
        check(edits.length === 1 && edit.length === 3 && a !== b);
        const i = integer(a, 0, layers.length - 1),
          j = integer(b, 0, layers.length - 1);
        add(
          op,
          `Layer ${i} ↔ ${j}`,
          () => keymap.moveLayer(i, j),
          (view) => {
            const rows = view.keyboard!.layers;
            [rows[i], rows[j]] = [rows[j], rows[i]];
            rows[i].index = i;
            rows[j].index = j;
            view.keyboard!.encoders?.forEach(({ layers }) => {
              [layers[i], layers[j]] = [layers[j], layers[i]];
            });
          },
        );
        break;
      }
      case "layerName": {
        const layer = layers[integer(a)];
        check(layer && edit.length === 3);
        const next = name(b, keymap.maxLayerNameLength || 32);
        add(
          op + a,
          `Layer ${a}: ${layer.name} → ${next}`,
          () => keymap.setLayerName(layer.id, next),
          (view) => {
            view.keyboard!.layers[a].name = next;
          },
        );
        break;
      }
      case "saveKeymap":
      case "discardKeymap": {
        check(edits.length === 1 && edit.length === 1 && k.hasUnsavedChanges);
        const save = op === "saveKeymap";
        writes.push({
          confirm: true,
          description: save
            ? "Save all Keymap changes"
            : "Discard all unsaved Keymap changes",
          run: save ? k.saveKeymap : k.discardKeymap,
          project: ({ keyboard }) => {
            keyboard!.hasUnsavedChanges = false;
          },
        });
        break;
      }
      case "selectLayer":
      case "deleteLayer": {
        const index = integer(a, 0, layers.length - 1);
        check(edits.length === 1 && edit.length === 2);
        const remove = op === "deleteLayer";
        check(!remove || layers.length > 1);
        const selected = k.selectedLayerIndex;
        const next = !remove
          ? index
          : selected > index
            ? selected - 1
            : Math.min(selected, layers.length - 2);
        writes.push({
          confirm: remove,
          description:
            (remove ? "Delete" : "Select") +
            " Layer " +
            index +
            " " +
            layers[index].name,
          run: async () => {
            if (remove && !(await keymap.removeLayer(index))) return false;
            k.selectLayer(next);
            return true;
          },
          project: ({ keyboard }) => {
            const view = keyboard!;
            view.selectedLayer = next;
            if (remove) {
              view.layers.splice(index, 1);
              view.encoders?.forEach((sensor) =>
                sensor.layers.splice(index, 1),
              );
              view.layers.forEach((l, i) => (l.index = i));
              view.freeLayers++;
              view.removedLayerIds.push(layers[index].id);
              view.removedLayerIds.sort((a, b) => a - b);
            }
          },
        });
        break;
      }
      case "restoreLayer": {
        check(
          edits.length === 1 &&
            edit.length === 2 &&
            keymap.removedLayerIds.includes(integer(a)),
        );
        add(
          op,
          "Restore layer ID " + a,
          async () => {
            if (!(await keymap.restoreLayer(a, layers.length))) return false;
            k.selectLayer(layers.length);
            return true;
          },
          ({ keyboard }) => {
            keyboard!.selectedLayer = layers.length;
            keyboard!.freeLayers--;
            keyboard!.removedLayerIds = keyboard!.removedLayerIds.filter(
              (id) => id !== a,
            );
          },
        );
        break;
      }
      case "addLayer": {
        check(
          edits.length === 1 &&
            (keymap.removedLayerIds?.length ?? keymap.availableLayers) > 0 &&
            edit.length === 2,
        );
        const next = name(a, keymap.maxLayerNameLength || 32);
        add(
          op,
          `+ Layer ${next}`,
          async () => {
            const created = await keymap.addLayer();
            signal.throwIfAborted();
            if (!created) return false;
            k.selectLayer(created.index);
            return keymap.setLayerName(created.layer.id, next);
          },
          (view) => {
            const catalog = view.keyboard!;
            catalog.selectedLayer = catalog.layers.length;
            catalog.freeLayers--;
            catalog.removedLayerIds?.shift();
            catalog.encoders?.forEach((sensor) =>
              sensor.layers.push({ cw: null, ccw: null }),
            );
            const transparent = behaviors(k).get("TRANS");
            if (transparent === undefined) return;
            // Predict a transparent layer. The firmware-assigned ID and any
            // non-default bindings will be supplied by the next diff.
            const initial = label(k, {
              behaviorId: transparent,
              param1: 0,
              param2: 0,
            });
            catalog.layers.push({
              id: -1,
              index: catalog.layers.length,
              name: next,
              keys: (catalog.positions ?? catalog.layers[0].keys).map(
                (_, position) => [position, initial],
              ),
            });
          },
        );
        break;
      }
      case "macroTapMs":
        check(macro.globalSettings);
        timed(0, 10000, macro.setTapMs, (catalog, n) => {
          catalog.macro!.tapMs = n;
        });
        break;
      case "comboTimeoutMs":
        check(combo.globalSettings);
        timed(1, 65535, combo.setTimeoutMs, (catalog, n) => {
          catalog.combo!.timeoutMs = n;
        });
        break;
      case "comboPriorIdleMs":
        check(combo.globalSettings);
        timed(0, 65535, combo.setRequirePriorIdleMs, (catalog, n) => {
          catalog.combo!.requirePriorIdleMs = n;
        });
        break;
      case "tapdanceIntervalMs":
        check(dance.globalSettings);
        timed(1, 2000, dance.saveInterval, (catalog, n) => {
          catalog.tapdance!.intervalMs = n;
        });
        break;
      case "comboSlowRelease": {
        check(
          combo.globalSettings && typeof a === "boolean" && edit.length === 2,
        );
        add(
          op,
          `${op} → ${a}`,
          () => combo.setSlowRelease(a, false),
          (view) => {
            view.keyboard!.combo!.slowRelease = a;
          },
        );
        break;
      }
      case "macroName":
      case "comboName":
      case "tapdanceName": {
        check(edit.length === 3);
        const idx = integer(a);
        const next = name(
          b,
          op === "macroName"
            ? macro.maxNameLength
            : op === "comboName"
              ? 64
              : (dance.globalSettings?.maxNameLength ?? 0),
        );
        const old = macro.macros.find((m) => m.slot === idx);
        const run =
          op === "macroName"
            ? old && (() => macro.renameMacro(old.name, next))
            : op === "comboName"
              ? combo.combos.some((e) => e.index === idx) &&
                (() => combo.setComboName(idx, next, false))
              : dance.entries.some((e) => e.index === idx) &&
                (() => dance.rename(idx, next));
        check(run);
        add(op + idx, `${op} [${idx}] → ${next}`, run, (view) => {
          const catalog = view.keyboard!;
          const entry =
            op === "macroName"
              ? catalog.macro?.entries.find((m) => m.slot === idx)
              : op === "comboName"
                ? catalog.combo?.entries.find((e) => e.index === idx)
                : catalog.tapdance?.entries.find((e) => e.index === idx);
          if (entry) entry.name = next;
        });
        break;
      }
      case "macro": {
        check(
          macro.globalSettings &&
            edit.length === 3 &&
            Array.isArray(b) &&
            b.length > 0 &&
            b.length <= 64,
        );
        const steps: MacroStep[] = b.map((step) => {
          if (typeof step === "string") return { tap: binding(k, step) };
          if (typeof step === "number")
            return { delay: { delayMs: integer(step, 1) } };
          check(
            Array.isArray(step) &&
              step.length === 2 &&
              (step[0] === "up" || step[0] === "down"),
          );
          return { [step[0]]: binding(k, step[1]) };
        });
        check(getRuntimeMacroEncodedSize(steps) <= macro.maxMacroBytes);
        const macroId = behaviors(k).get("MACRO");
        check(
          steps.every(
            (s) =>
              !(s.down ?? s.up ?? s.tap) ||
              (s.down ?? s.up ?? s.tap)?.behaviorId !== macroId,
          ),
        );
        if (typeof a === "string") {
          const next = name(a, macro.maxNameLength);
          check(!macro.macros.some((m) => m.name === next));
          add(
            "newMacro",
            `+ Macro ${next}`,
            () => macro.createMacro(next, steps),
            (view) => {
              // The slot is allocated by firmware and will arrive in the patch.
              view.keyboard!.macro!.entries.push({ slot: -1, name: next });
            },
          );
        } else {
          const slot = integer(a);
          check(macro.macros.some((m) => m.slot === slot));
          add(
            op + slot,
            `Macro [${slot}] → ${steps.length} steps`,
            async () => {
              if (!(await macro.setMacroStepCount(slot, steps.length, false)))
                return false;
              for (const [index, step] of steps.entries()) {
                signal.throwIfAborted();
                if (!(await macro.setMacroStep(slot, index, step, false)))
                  return false;
              }
              await macro.loadMacros();
              return true;
            },
            // Macro contents are never included in the catalog.
            () => {},
          );
        }
        // Keep the full sequence in the local confirmation only.
        const write = writes[writes.length - 1];
        write.confirm = true;
        write.confirmationDetails =
          write.description +
          "\n" +
          b
            .map((step) =>
              typeof step === "number"
                ? step + " ms"
                : typeof step === "string"
                  ? "tap " + JSON.stringify(step)
                  : step[0] + " " + JSON.stringify(step[1]),
            )
            .join(" → ");
        break;
      }
      case "tapdance": {
        check(
          dance.globalSettings &&
            edit.length === 3 &&
            Array.isArray(b) &&
            b.length > 0 &&
            b.length <= 3,
        );
        const actions = b.map((v) => binding(k, v));
        check(actions.every((v) => v.behaviorId !== behaviors(k).get("TD")));
        const config = {
          singleBinding: actions[0],
          doubleBinding: actions[1],
          tripleBinding: actions[2],
        };
        const labels = TAP_DANCE_ACTIONS.map((_, i) => label(k, actions[i]));
        if (typeof a === "string") {
          const next = name(a, dance.globalSettings.maxNameLength);
          check(!dance.entries.some((e) => e.name === next));
          add(
            "newDance",
            `+ Tapdance ${next}`,
            async () => {
              const index = await dance.create(next);
              signal.throwIfAborted();
              return index !== null && dance.save(index, config, false);
            },
            (view) => {
              view.keyboard!.tapdance!.entries.push({
                index: -1,
                name: next,
                actions: labels,
              });
            },
          );
        } else {
          const idx = integer(a);
          check(dance.entries.some((e) => e.index === idx));
          add(
            op + idx,
            `Tapdance [${idx}] → ${b.join(", ")}`,
            () => dance.save(idx, config, false),
            (view) => {
              view.keyboard!.tapdance!.entries.find(
                (e) => e.index === idx,
              )!.actions = labels;
            },
          );
        }
        break;
      }
      case "combo": {
        check(
          combo.globalSettings &&
            edit.length === 3 &&
            b &&
            typeof b === "object" &&
            !Array.isArray(b),
        );
        const old = combo.combos.find((e) => e.index === a);
        check(old || a === "new");
        const draft = old
          ? comboToDraft(old, keymap.behaviors)
          : createDraft(
              combo.combos,
              combo.globalSettings.maxCombo,
              keymap.behaviors,
            );
        if (!old)
          check(
            !combo.combos.some((e) => e.index === draft.index) &&
              b.keyPositions &&
              b.binding,
          );
        for (const [field, v] of Object.entries(b)) {
          switch (field) {
            case "binding":
              draft.behavior = binding(k, v);
              break;
            case "keyPositions":
              check(Array.isArray(v) && new Set(v).size === v.length);
              draft.keyPositions = v.map((p) =>
                resolvePosition(k, k.selectedLayerIndex, p),
              );
              check(new Set(draft.keyPositions).size === v.length);
              break;
            case "enabled":
              check(typeof v === "boolean");
              draft.enabled = v;
              break;
            case "timeoutMs":
            case "requirePriorIdleMs":
              draft[field] = integer(v);
              break;
            case "slowReleaseOverride":
              draft.slowReleaseOverride = integer(v, 0, 2) as 0 | 1 | 2;
              break;
            case "layerMask":
              draft.layerMask = integer(v, 0, 0xffffffff);
              break;
            default:
              throw Error();
          }
        }
        check(!validateCombo(draft, combo.globalSettings.maxCombo, (s) => s));
        add(
          op + draft.index,
          `Combo [${draft.index}] → ${JSON.stringify(b)}`,
          () => combo.setCombo(draft, false),
          (view) => {
            const entries = view.keyboard!.combo!.entries;
            const { behavior, ...fields } = draft;
            const projected = { ...fields, binding: label(k, behavior) };
            const entry = entries.find((e) => e.index === draft.index);
            if (!entry) entries.push(projected);
            else {
              // A separate comboName edit may already have changed the name.
              Object.assign(entry, projected, { name: entry.name });
            }
          },
        );
        break;
      }
      default:
        throw Error();
    }
  }
  return writes;
}
