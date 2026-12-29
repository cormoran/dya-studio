import * as C from "../../../proto/cormoran/runtime_combo/runtime_combo";
import * as M from "../../../proto/cormoran/runtime_macro/runtime_macro";
import * as D from "../../../proto/cormoran/runtime_tapdance/runtime_tapdance";
import { RuntimeComboHandler } from "../../transport/demo-runtime-combo";
import { RuntimeMacroHandler } from "../../transport/demo-runtime-macro";
import { RuntimeTapDanceHandler } from "../../transport/demo-runtime-tapdance";
import { translateDya2Binding, type Dya2Binding } from "../dya2Bindings";
import {
  captureDya2Runtime,
  prepareDya2Runtime,
  validateDya2Runtime,
  type Dya2Runtime,
  type RuntimeRpc,
} from "../dya2Runtime";

const services = [
  "cormoran__runtime_combo",
  "cormoran__runtime_macro",
  "cormoran__runtime_tapdance",
];
function demo(): RuntimeRpc {
  const combo = new RuntimeComboHandler();
  const macro = new RuntimeMacroHandler();
  // The DYA OS allocator reuses low slots after the existing bank is cleared.
  Object.assign(macro, { nextSlot: 0 });
  const dance = new RuntimeTapDanceHandler();
  Object.assign(dance, { nextId: 0 });
  return async (id, payload) => {
    switch (id) {
      case services[0]:
        return C.Response.encode(
          combo.process(C.Request.decode(payload)),
        ).finish();
      case services[1]:
        return M.Response.encode(
          macro.process(M.Request.decode(payload)),
        ).finish();
      case services[2]:
        return D.Response.encode(
          dance.process(D.Request.decode(payload)),
        ).finish();
      default:
        throw new Error(id);
    }
  };
}
const source = [
  { localId: 100, displayName: "Key Press" },
  { localId: 101, displayName: "Runtime Macro" },
];
const target = [
  { localId: 1, displayName: "Key Press" },
  { localId: 8, displayName: "Runtime Macro" },
];
const key = { behaviorId: 100, param1: 0x70004, param2: 0 };
const macro = { behaviorId: 101, param1: 8, param2: 0 };
const translate = (
  b: Dya2Binding,
  remap: Parameters<typeof translateDya2Binding>[3],
) => translateDya2Binding(b, source, target, remap);
const snapshot: Dya2Runtime = {
  macro: {
    tapMs: 21,
    entries: [
      {
        name: "sparse",
        slot: 2,
        steps: [{ down: key }, { delayMs: 5 }, { up: key }],
      },
      { name: "mapped", slot: 8, steps: [{ tap: key }, { packed: [4, 133] }] },
    ],
  },
  combo: {
    timeoutMs: 46,
    requirePriorIdleMs: 51,
    slowRelease: true,
    entries: [
      {
        index: 4,
        name: "combo",
        keyPositions: [23, 44],
        behavior: macro,
        layerMask: 12,
        enabled: false,
        timeoutMs: 14,
        requirePriorIdleMs: 71,
        slowReleaseOverride: 2,
      },
    ],
  },
  dance: {
    intervalMs: 156,
    entries: [{ name: "triple", index: 17, taps: [key, macro, key] }],
  },
};

test("JSON round trip remaps nested macro slots and tap dance IDs and verifies device state", async () => {
  const rpc = demo();
  const before = await captureDya2Runtime(rpc, services);
  const plan = prepareDya2Runtime(
    JSON.parse(JSON.stringify(snapshot)),
    before,
    translate,
    target,
  );
  const ids = await plan.apply(rpc);
  const actual = await captureDya2Runtime(rpc, services);
  expect(ids.macros.get(8)).toBe(0);
  expect(ids.macros.get(2)).toBe(2);
  expect(ids.dances.get(17)).toBe(actual.dance!.entries[0].index);
  expect(actual.dance!.entries[0].taps[1]).toEqual({
    behaviorId: 8,
    param1: 0,
    param2: 0,
  });
  expect(
    actual.combo!.entries.find((c) => c.name === "combo")?.behavior,
  ).toEqual({ behaviorId: 8, param1: 0, param2: 0 });
  expect(actual.macro!.entries[0].steps[1]).toEqual({ packed: [4, 133] });
  plan.verify(actual);
  actual.combo!.slowRelease = false;
  expect(() => plan.verify(actual)).toThrow("combo verification");
});

test("incomplete and malformed snapshots fail closed before any write", async () => {
  await expect(captureDya2Runtime(async () => null, services)).rejects.toThrow(
    "no response",
  );
  expect(() =>
    validateDya2Runtime({
      ...snapshot,
      macro: {
        ...snapshot.macro,
        entries: [...snapshot.macro!.entries, ...snapshot.macro!.entries],
      },
    }),
  ).toThrow("duplicate");
  expect(() => prepareDya2Runtime(snapshot, {}, translate, target)).toThrow(
    "macro settings",
  );
  expect(() =>
    prepareDya2Runtime(
      {
        ...snapshot,
        macro: {
          tapMs: 1,
          entries: [
            { name: "large", slot: 1, steps: [{ packed: Array(11).fill(4) }] },
          ],
        },
      },
      snapshot,
      translate,
      target,
    ),
  ).toThrow("32 expanded");
  expect(() =>
    prepareDya2Runtime(
      {
        ...snapshot,
        dance: {
          intervalMs: 200,
          entries: [{ name: "長".repeat(9), index: 1, taps: [] }],
        },
      },
      snapshot,
      translate,
      target,
    ),
  ).toThrow("tap dance name");
  expect(() =>
    prepareDya2Runtime(
      {
        ...snapshot,
        dance: {
          intervalMs: 200,
          entries: [
            { name: "x", index: 1, taps: [{ ...key, behaviorId: 888 }] },
          ],
        },
      },
      snapshot,
      translate,
      target,
    ),
  ).toThrow("888");
});

test("a rejected macro rewrite discards its RAM changes and stops before the next subsystem", async () => {
  const rpc = demo();
  const before = await captureDya2Runtime(rpc, services);
  const plan = prepareDya2Runtime(snapshot, before, translate, target);
  let discarded = false;
  await expect(
    plan.apply(async (id, data) => {
      expect(id).toBe(services[1]);
      const request = M.Request.decode(data);
      if (request.discardMacros) discarded = true;
      if (request.setMacroStep)
        return M.Response.encode({ error: { message: "busy" } }).finish();
      return rpc(id, data);
    }),
  ).rejects.toThrow("busy");
  expect(discarded).toBe(true);
});

test("save matched RAM sections without creating entries or touching absent sections", async () => {
  const rpc = demo();
  const before = await captureDya2Runtime(rpc, services);
  const identity = (b: Dya2Binding) => b;
  const behaviors = [{ localId: 10, displayName: "Key Press" }];
  const sent: string[] = [];
  const logging: RuntimeRpc = async (id, payload) => {
    sent.push(id);
    if (id === services[0])
      expect(C.Request.decode(payload).save).toBeDefined();
    if (id === services[1])
      expect(M.Request.decode(payload).saveMacros).toBeDefined();
    if (id === services[2])
      expect(D.Request.decode(payload).save).toBeDefined();
    return rpc(id, payload);
  };
  await prepareDya2Runtime({}, before, identity, behaviors).apply(logging);
  expect(sent).toEqual([]);
  await prepareDya2Runtime(
    { dance: before.dance },
    before,
    identity,
    behaviors,
  ).apply(logging);
  expect(sent).toEqual([services[2]]);
  sent.length = 0;
  await prepareDya2Runtime(before, before, identity, behaviors).apply(logging);
  expect(sent.sort()).toEqual([...services].sort());
});

test("repeated imports preserve a missing RTD 0 when the destination allocates ID 0 to a different entry", async () => {
  const rpc = demo();
  const backup: Dya2Runtime = {
    dance: {
      intervalMs: 205,
      entries: [{ index: 9, name: "Other", taps: [key] }],
    },
  };
  const dance = services[2];
  const tapSource = [
    ...source,
    { localId: 111, displayName: "Runtime Tap Dance" },
  ];
  const tapTarget = [
    ...target,
    { localId: 10, displayName: "Runtime Tap Dance" },
  ];
  const unassigned = { behaviorId: 111, param1: 0, param2: 0 };
  for (let attempt = 0; attempt < 2; attempt++) {
    const before = await captureDya2Runtime(rpc, [dance]);
    const plan = prepareDya2Runtime(backup, before, translate, target);
    expect(() =>
      translateDya2Binding(unassigned, tapSource, tapTarget, plan),
    ).not.toThrow();
    const remap = await plan.apply(rpc);
    const after = await captureDya2Runtime(rpc, [dance]);
    plan.verify(after);
    const active = after.dance!.entries[0].index;
    expect(active).toBe(0);
    expect(
      translateDya2Binding(unassigned, tapSource, tapTarget, remap).param1,
    ).not.toBe(active);
    expect(remap.dances.get(9)).toBe(active);
  }
});
