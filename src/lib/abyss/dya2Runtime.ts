// Save writable runtime values, never RPC envelopes, firmware-specific cache
// metadata or raw requests. Validate a file again before building any writes.
import { z } from "zod";
import * as C from "../../proto/cormoran/runtime_combo/runtime_combo";
import * as M from "../../proto/cormoran/runtime_macro/runtime_macro";
import * as D from "../../proto/cormoran/runtime_tapdance/runtime_tapdance";
import { getRuntimeMacroEncodedSize } from "../runtimeMacroCodec";
import { TAP_DANCE_ACTIONS } from "../runtimeTapDance";
import type { Dya2Behavior, Dya2Binding } from "./dya2Bindings";

export type RuntimeRpc = (
  id: string,
  payload: Uint8Array,
) => Promise<Uint8Array | null | undefined>;

const COMBO = "cormoran__runtime_combo";
const MACRO = "cormoran__runtime_macro";
const DANCE = "cormoran__runtime_tapdance";
const uint = z.uint32();
const name = z
  .string()
  .max(256)
  .refine((s) => !s.includes("\0"));
const binding = z.strictObject({
  behaviorId: uint,
  param1: uint,
  param2: uint,
});
const step = z.union([
  z.strictObject({ tap: binding }),
  z.strictObject({ down: binding }),
  z.strictObject({ up: binding }),
  z.strictObject({ delayMs: uint }),
  z.strictObject({ packed: z.array(uint.max(255)).max(4096) }),
]);
const runtime = z.strictObject({
  combo: z
    .strictObject({
      timeoutMs: uint,
      slowRelease: z.boolean(),
      requirePriorIdleMs: uint,
      entries: z
        .array(
          z.strictObject({
            index: uint,
            name,
            keyPositions: z.array(uint.max(85)).min(2).max(86),
            behavior: binding,
            layerMask: uint,
            enabled: z.boolean(),
            timeoutMs: uint,
            requirePriorIdleMs: uint,
            slowReleaseOverride: z.literal([0, 1, 2]),
          }),
        )
        .max(256),
    })
    .optional(),
  macro: z
    .strictObject({
      tapMs: uint,
      entries: z
        .array(
          z.strictObject({
            slot: uint,
            name: name.min(1),
            steps: z.array(step).max(4096),
          }),
        )
        .max(256),
    })
    .optional(),
  dance: z
    .strictObject({
      intervalMs: uint,
      entries: z
        .array(
          z.strictObject({
            index: uint,
            name: name.min(1),
            taps: z.array(binding).max(3),
          }),
        )
        .max(256),
    })
    .optional(),
});

export type Dya2Runtime = z.infer<typeof runtime>;
type Step = z.infer<typeof step>;
function check(ok: unknown, why: string): asserts ok {
  if (!ok) throw new Error("DYA2 runtime: " + why);
}
function unique(entries: (string | number)[]) {
  check(
    new Set(entries).size === entries.length,
    "duplicate name, index or combo position",
  );
}

export function validateDya2Runtime(snapshot: unknown): Dya2Runtime {
  const data = runtime.parse(snapshot);
  const { macro, combo, dance } = data;
  if (macro) {
    unique(macro.entries.map((x) => x.slot));
    unique(macro.entries.map((x) => x.name));
    macro.entries.sort((a, b) => a.slot - b.slot);
  }
  for (const part of [combo, dance]) {
    if (!part) continue;
    unique(part.entries.map((x) => x.index));
    part.entries.sort((a, b) => a.index - b.index);
  }
  if (dance) unique(dance.entries.map((x) => x.name));
  for (const item of combo?.entries ?? []) unique(item.keyPositions);
  return data;
}

function channel(rpc: RuntimeRpc) {
  async function call<T extends { error?: { message: string } }>(
    id: string,
    bytes: Uint8Array,
    decode: (data: Uint8Array) => T,
  ) {
    const raw = await rpc(id, bytes);
    check(raw, "no response from " + id);
    const reply = decode(raw);
    check(!reply.error, id + " " + reply.error?.message);
    return reply;
  }
  return {
    combo: (req: C.Request) =>
      call(COMBO, C.Request.encode(req).finish(), C.Response.decode),
    macro: (req: M.Request) =>
      call(MACRO, M.Request.encode(req).finish(), M.Response.decode),
    dance: (req: D.Request) =>
      call(DANCE, D.Request.encode(req).finish(), D.Response.decode),
  };
}

function captureStep(s: M.MacroStep): Step {
  if (s.down) return { down: s.down };
  if (s.up) return { up: s.up };
  if (s.tap) return { tap: s.tap };
  if (s.delay) return { delayMs: s.delay.delayMs };
  check(s.keyTapSequence, "empty macro step");
  return { packed: Array.from(s.keyTapSequence.packedKeys) };
}
function wireStep(s: Step): M.MacroStep {
  if ("delayMs" in s) return { delay: { delayMs: s.delayMs } };
  if ("packed" in s)
    return { keyTapSequence: { packedKeys: Uint8Array.from(s.packed) } };
  return s;
}

export async function captureDya2Runtime(
  rpc: RuntimeRpc,
  supported: readonly string[],
): Promise<Dya2Runtime> {
  const { combo, macro, dance } = channel(rpc);
  const result: Dya2Runtime = {};
  if (supported.includes(COMBO)) {
    const global = (await combo({ getGlobalSettings: {} })).getGlobalSettings
      ?.settings;
    const list = (await combo({ listCombos: {} })).listCombos;
    check(global && list, "incomplete combo list");
    const { timeoutMs, slowRelease, requirePriorIdleMs } = global;
    result.combo = { timeoutMs, slowRelease, requirePriorIdleMs, entries: [] };
    for (const item of list.combos) {
      // Disabled compile-time tombstones carry no chord on the DYA2.
      if (!item.enabled && !item.keyPositions.length) continue;
      const {
        index,
        name,
        keyPositions,
        behavior,
        layerMask,
        enabled,
        timeoutMs,
        requirePriorIdleMs,
        slowReleaseOverride,
      } = item;
      check(behavior && slowReleaseOverride >= 0, "incomplete combo");
      result.combo.entries.push({
        index,
        name,
        keyPositions,
        behavior,
        layerMask,
        enabled,
        timeoutMs,
        requirePriorIdleMs,
        slowReleaseOverride: slowReleaseOverride as 0 | 1 | 2,
      });
    }
  }
  if (supported.includes(MACRO)) {
    const global = (await macro({ getMacroGlobalSettings: {} }))
      .getMacroGlobalSettings?.settings;
    const list = (await macro({ listMacros: {} })).listMacros;
    check(global && list, "incomplete macro list");
    result.macro = { tapMs: global.tapMs, entries: [] };
    for (const { slot, name } of list.macros) {
      const detail = (await macro({ getMacro: { slot } })).getMacro?.macro;
      check(
        detail?.slot === slot && detail.name === name,
        "macro changed while reading",
      );
      result.macro.entries.push({
        slot,
        name,
        steps: detail.steps.map(captureStep),
      });
    }
  }
  if (supported.includes(DANCE)) {
    const global = (await dance({ getGlobal: {} })).global;
    check(global?.apiVersion === 2, "tap dance API v2 required");
    result.dance = { intervalMs: global.intervalMs, entries: [] };
    let afterId = 0;
    const seen = new Set<number>();
    for (;;) {
      const page = (
        await dance({ list: { afterId, hasAfterId: seen.size > 0 } })
      ).list;
      check(page, "missing tap dance page");
      for (const { index, name } of page.entries) {
        check(
          !seen.has(index) && seen.size < Math.min(global.usedEntries, 256),
          "invalid tap dance pagination",
        );
        seen.add(index);
        const entry = (await dance({ get: { index } })).state;
        check(
          entry?.config && entry.index === index && entry.name === name,
          "tap dance changed while reading",
        );
        const taps = TAP_DANCE_ACTIONS.map(
          (key) => entry.config?.[key] ?? D.Binding.create(),
        );
        while (taps.length && !taps[taps.length - 1].behaviorId) taps.pop();
        result.dance.entries.push({ index, name, taps });
      }
      if (!page.hasMore) break;
      check(
        page.entries.length &&
          (page.nextAfterId > afterId || seen.size === page.entries.length),
        "invalid tap dance page",
      );
      afterId = page.nextAfterId;
    }
    check(seen.size === global.usedEntries, "incomplete tap dance list");
  }
  return validateDya2Runtime(result);
}

type Remap = { macros: Map<number, number>; dances: Map<number, number> };

// DYA OS uses a fixed-size runtime bank. Retain valid slots even if deleted
// entries have left gaps. A sparse higher source slot can use an empty slot.
function slots(ids: number[], capacity: number) {
  check(ids.length <= capacity, "more than " + capacity + " entries");
  const free = Array.from({ length: capacity }, (_, n) => n).filter(
    (n) => !ids.includes(n),
  );
  return new Map(ids.map((id) => [id, id < capacity ? id : free.shift()!]));
}

// A previously unassigned reference (such as factory RTD 0) must not trigger
// an unrelated entry after ID compaction. If there is no spare macro slot,
// leave the collision for the binding translator to reject during preflight.
function protectUnassigned(map: Map<number, number>, max: number) {
  const occupied = new Set(map.values());
  let unused = max;
  while (occupied.has(unused)) unused--;
  if (unused < 0) return;
  for (const id of occupied) if (!map.has(id)) map.set(id, unused);
}

function translateSteps(
  steps: Step[],
  tapMs: number,
  translate: (b: Dya2Binding) => Dya2Binding,
) {
  let count = 0;
  const held: number[] = [];
  const result = steps.map((step): Step => {
    if ("delayMs" in step) {
      check(step.delayMs <= 65535, "delay exceeds 65535 ms");
      count++;
      return step;
    }
    if ("packed" in step) {
      check(
        step.packed.every((k) => (k & 127) >= 4),
        "invalid packed keyboard usage",
      );
      check(
        !step.packed.length || !tapMs || held.length < 8,
        "too many keys held during packed tap",
      );
      count += step.packed.length * (tapMs ? 3 : 1);
      return step;
    }
    if ("tap" in step) {
      count += tapMs ? 3 : 1;
      check(!tapMs || held.length < 8, "too many keys held during tap");
      return { tap: translate(step.tap) };
    }
    count++;
    if ("down" in step) {
      const down = translate(step.down);
      held.push(down.param1);
      check(held.length <= 8, "too many keys held");
      return { down };
    }
    const up = translate(step.up);
    const i = held.indexOf(up.param1);
    check(i >= 0, "unmatched macro release");
    held.splice(i, 1);
    return { up };
  });
  check(count <= 32 && steps.length <= 32, "macro exceeds 32 expanded steps");
  check(
    getRuntimeMacroEncodedSize(result.map(wireStep)) <= 132,
    "macro exceeds 132 bytes",
  );
  return result;
}

export function prepareDya2Runtime(
  snapshot: unknown,
  target: Dya2Runtime,
  translate: (b: Dya2Binding, remap: Remap) => Dya2Binding,
  targetBehaviors: readonly Dya2Behavior[],
  layoutChanged = false,
) {
  const desired = validateDya2Runtime(snapshot);
  const { macro, combo, dance } = desired;
  const macros = slots(macro?.entries.map((x) => x.slot) ?? [], 4);
  const dances = new Map<number, number>();
  protectUnassigned(macros, 3);
  const remap = { macros, dances };
  const bytes = (s: string) => new TextEncoder().encode(s).length;
  function nested(b: Dya2Binding, keyOnly = false) {
    const result = translate(b, remap);
    const entry = targetBehaviors.find((t) => t.localId === result.behaviorId);
    const key = entry?.alias === "kp" || entry?.displayName === "Key Press";
    check(
      key ||
        (!keyOnly &&
          entry &&
          (["mo", "none", "rmacro"].includes(entry.alias ?? "") ||
            ["None", "Momentary Layer", "Runtime Macro"].includes(
              entry.displayName,
            ))),
      "unsupported action in a runtime entry",
    );
    return result;
  }
  if (macro) {
    check(target.macro && macro.tapMs <= 65535, "unsupported macro settings");
    for (const m of macro.entries) {
      check(bytes(m.name) <= 32, "macro name exceeds 32 bytes");
      m.slot = macros.get(m.slot)!;
      m.steps = translateSteps(m.steps, macro.tapMs, (b) => nested(b, true));
    }
  }
  if (combo) {
    check(
      target.combo &&
        combo.timeoutMs > 0 &&
        combo.timeoutMs <= 65535 &&
        combo.requirePriorIdleMs <= 65535,
      "unsupported combo settings",
    );
    const indexes = slots(
      combo.entries.map((x) => x.index),
      8,
    );
    for (const c of combo.entries) {
      check(
        c.keyPositions.length <= 4 &&
          bytes(c.name) <= 64 &&
          c.timeoutMs <= 65535 &&
          c.requirePriorIdleMs <= 65535 &&
          c.layerMask < 4096,
        "unsupported combo " + c.index,
      );
      c.index = indexes.get(c.index)!;
      c.behavior = nested(c.behavior);
    }
  }
  if (dance) {
    check(
      target.dance &&
        dance.intervalMs > 0 &&
        dance.intervalMs <= 2000 &&
        dance.entries.length <= 4,
      "unsupported tap dance settings or capacity",
    );
    for (const d of dance.entries) {
      check(
        bytes(d.name) <= 24 && !/^[\t\n\f\r ]|[\t\n\f\r ]$/.test(d.name),
        "unsupported tap dance name",
      );
      d.taps = d.taps.map((b) => nested(b));
      const existing = target.dance.entries.find((e) => e.name === d.name);
      // IDs for new entries are assigned by the firmware's create response.
      dances.set(d.index, existing?.index ?? Math.min(d.index, 65534));
    }
  }
  protectUnassigned(dances, 65534);
  const same = (a: unknown, b: unknown) =>
    JSON.stringify(a) === JSON.stringify(b);
  const expected = validateDya2Runtime(desired);
  return {
    ...remap,
    async apply(rpc: RuntimeRpc) {
      const io = channel(rpc);
      // Reads include unsaved RAM edits. Commit even when the visible values
      // already match. The OS avoids a flash write for identical saved data.
      if (expected.macro && target.macro) {
        if (same(expected.macro, target.macro))
          check(
            (await io.macro({ saveMacros: {} })).status,
            "macro save failed",
          );
        else await writeMacros(io, target.macro, expected.macro);
      }
      if (expected.combo && target.combo) {
        if (!layoutChanged && same(expected.combo, target.combo))
          check((await io.combo({ save: {} })).status, "combo save failed");
        else await writeCombos(io, target.combo, expected.combo);
      }
      if (dance && target.dance && expected.dance) {
        if (same(expected.dance, target.dance))
          check((await io.dance({ save: {} })).status, "tap dance save failed");
        else await writeDances(io, target.dance, expected.dance, dances);
        for (const id of dances.keys()) {
          if (!dance.entries.some((entry) => entry.index === id))
            dances.delete(id);
        }
        protectUnassigned(dances, 65534);
      }
      return remap;
    },
    verify(actual: Dya2Runtime) {
      const read = validateDya2Runtime(actual);
      const wanted = validateDya2Runtime(expected);
      for (const key of ["macro", "combo", "dance"] as const)
        check(
          !wanted[key] || same(wanted[key], read[key]),
          key + " verification failed",
        );
    },
  };
}

type Channel = ReturnType<typeof channel>;
type Part<K extends keyof Dya2Runtime> = NonNullable<Dya2Runtime[K]>;

async function writeMacros(
  io: Channel,
  before: Part<"macro">,
  after: Part<"macro">,
) {
  const send = async (req: M.Request) =>
    check((await io.macro(req)).status, "macro write failed");
  try {
    for (const { name } of before.entries)
      await send({ deleteMacro: { name } });
    await send({ setTapMs: { tapMs: after.tapMs, persist: false } });
    // Create allocates the lowest free slot. Reserve holes in RAM only.
    const holes: string[] = [];
    let next = 0;
    for (const { slot, name, steps } of after.entries) {
      while (next < slot) {
        let temporary = "slot-" + next++;
        while (after.entries.some((e) => e.name === temporary))
          temporary += "_";
        holes.push(temporary);
        await send({ createMacro: { name: temporary, persist: false } });
      }
      await send({ createMacro: { name, persist: false } });
      next++;
      await send({
        setMacroStepCount: { slot, stepCount: steps.length, persist: false },
      });
      for (const [stepIndex, step] of steps.entries())
        await send({
          setMacroStep: {
            slot,
            stepIndex,
            step: wireStep(step),
            persist: false,
          },
        });
    }
    for (const name of holes) await send({ deleteMacro: { name } });
    await send({ saveMacros: {} });
  } catch (err) {
    await io.macro({ discardMacros: {} }).catch(() => {});
    throw err;
  }
}

async function writeCombos(
  io: Channel,
  before: Part<"combo">,
  after: Part<"combo">,
) {
  const send = async (req: C.Request) =>
    check((await io.combo(req)).status, "combo write failed");
  try {
    for (const { index } of before.entries)
      await send({ deleteCombo: { index, persist: false } });
    await send({
      setTimeoutMs: { timeoutMs: after.timeoutMs, persist: false },
    });
    await send({
      setSlowRelease: { slowRelease: after.slowRelease, persist: false },
    });
    await send({
      setRequirePriorIdleMs: {
        requirePriorIdleMs: after.requirePriorIdleMs,
        persist: false,
      },
    });
    for (const { name, ...entry } of after.entries) {
      await send({ setCombo: { ...entry, persist: false } });
      if (name)
        await send({
          setComboName: { name, index: entry.index, persist: false },
        });
    }
    await send({ save: {} });
  } catch (err) {
    await io.combo({ discard: {} }).catch(() => {});
    throw err;
  }
}

async function writeDances(
  io: Channel,
  before: Part<"dance">,
  after: Part<"dance">,
  ids: Map<number, number>,
) {
  try {
    check(
      (
        await io.dance({
          setInterval: { intervalMs: after.intervalMs, persist: false },
        })
      ).global,
      "interval write failed",
    );
    // Delete is immediately durable. Keep matching names to preserve their
    // stable IDs. Shrink from the end so no intermediate tap has a gap.
    for (const { name, index } of before.entries)
      if (!after.entries.some((e) => e.name === name))
        check(
          (await io.dance({ delete: { index } })).status,
          "tap dance delete failed",
        );
    for (const item of after.entries) {
      const found = before.entries.find((e) => e.name === item.name);
      const index =
        found?.index ??
        (await io.dance({ create: { name: item.name, persist: false } })).state
          ?.index;
      check(index !== undefined && index < 65535, "tap dance create failed");
      ids.set(item.index, index);
      item.index = index;
      for (
        let tapCount = found?.taps.length ?? 0;
        tapCount > item.taps.length;
        tapCount--
      )
        check(
          (
            await io.dance({
              set: {
                index,
                tapCount,
                binding: D.Binding.create(),
                persist: false,
              },
            })
          ).state,
          "tap dance clear failed",
        );
      for (const [i, binding] of item.taps.entries())
        check(
          (
            await io.dance({
              set: { index, tapCount: i + 1, binding, persist: false },
            })
          ).state,
          "tap dance write failed",
        );
    }
    check((await io.dance({ save: {} })).status, "tap dance save failed");
  } catch (err) {
    await io.dance({ discard: {} }).catch(() => {});
    throw err;
  }
}
