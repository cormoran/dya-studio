import { AiConversation } from "../aiConversation";
import {
  keyboardWrites,
  keyboardCatalog,
  localSwap,
  type AiKeyboard,
  KeyTargetError,
} from "../aiKeyboard";
import { candidates, validatePlan } from "../settingsAi";
import { Setting } from "../../proto/cormoran/zmk/custom_settings/custom_settings";
import { WriteMode } from "../../proto/zmk/runtime_input_processor/runtime_input_processor";

const a = { behaviorId: 11, param1: 0x70004, param2: 0 };
const s = { behaviorId: 11, param1: 0x70016, param2: 0 };
const mt = { behaviorId: 12, param1: 0x700e0, param2: a.param1 };

function setup(bindings = [a, s]) {
  const setBinding = jest.fn().mockResolvedValue(true);
  const keyboard = {
    selectedLayerIndex: 0,
    keymap: {
      isFullyLoaded: true,
      behaviors: new Map([
        [11, { displayName: "Key Press" }],
        [12, { displayName: "Mod-Tap" }],
      ]),
      keymap: { layers: [{ id: 7, name: "Base", bindings }] },
      setBinding,
      saveChanges: jest.fn(),
      discardChanges: jest.fn(),
    },
    combo: {
      globalSettings: { maxCombo: 4 },
      combos: [],
      setCombo: jest.fn().mockResolvedValue(true),
      setTimeoutMs: jest.fn().mockResolvedValue(true),
    },
    macro: {
      globalSettings: { tapMs: 30 },
      macros: [],
      macroDetails: new Map([[1, { name: "PRIVATE" }]]),
      setTapMs: jest.fn().mockResolvedValue(true),
    },
    dance: {
      entries: [],
      globalSettings: {},
      saveInterval: jest.fn().mockResolvedValue(true),
    },
    input: {
      processors: [
        { id: 2, name: "scroll", inertia: { inertiaEnabled: true } },
      ],
      setInertia: jest.fn(),
    },
  } as unknown as AiKeyboard;
  const controller = new AbortController();
  return {
    keyboard,
    setBinding,
    controller,
    plan: (edits: unknown) =>
      keyboardWrites(keyboard, edits, controller.signal),
  };
}
test("resolves Japanese swap against layer ID and preserves both parameters", async () => {
  const { keyboard, plan, setBinding } = setup([mt, s]);
  const [swap] = plan(localSwap("Ａ と Ｓ を入れ替えて。", 0)?.edits);
  expect(await swap.run()).toBe(true);
  expect(setBinding.mock.calls).toEqual([
    [7, 0, s],
    [7, 1, mt],
  ]);
  expect(keyboard.keymap.saveChanges).not.toHaveBeenCalled();
  expect(JSON.stringify(keyboardCatalog(keyboard))).not.toContain("PRIVATE");
});
test("assigns Bootloader to M only when advertised, using the device behavior ID", async () => {
  const { keyboard, plan, setBinding } = setup([a, { ...a, param1: 0x70010 }]);
  const edit = ["bind", 0, "M", "BOOT"];
  expect(keyboardCatalog(keyboard)?.bindings).not.toContain("BOOT");
  expect(() => plan([edit])).toThrow();
  keyboard.keymap.behaviors.set(71, {
    id: 71,
    displayName: "Bootloader",
    metadata: [],
  });
  expect(keyboardCatalog(keyboard)?.bindings).toContain("BOOT");
  expect(() => plan([["bind", 0, "M", "BOOT 1"]])).toThrow();
  expect(() =>
    plan([["combo", "new", { binding: "BOOT", keyPositions: [0, 1] }]]),
  ).toThrow();
  expect(setBinding).not.toHaveBeenCalled();
  expect(await plan([edit])[0].run()).toBe(true);
  expect(setBinding).toHaveBeenCalledTimes(1);
  expect(setBinding).toHaveBeenCalledWith(7, 1, {
    behaviorId: 71,
    param1: 0,
    param2: 0,
  });
  expect(keyboard.keymap.saveChanges).not.toHaveBeenCalled();
});
test("second write failure only rolls back the first position", async () => {
  const { plan, setBinding, keyboard } = setup();
  setBinding.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  expect(await plan([["swap", 0, "A", "S"]])[0].run()).toBe(false);
  expect(setBinding.mock.calls).toEqual([
    [7, 0, s],
    [7, 1, a],
    [7, 0, a],
  ]);
  expect(keyboard.keymap.discardChanges).not.toHaveBeenCalled();
});
test("disconnect stops subsequent writes", async () => {
  const { plan, setBinding, controller } = setup();
  setBinding.mockImplementationOnce(() => {
    controller.abort();
    return true;
  });
  await expect(plan([["swap", 0, "A", "S"]])[0].run()).rejects.toThrow();
  expect(setBinding).toHaveBeenCalledTimes(1);
});
test("rejects unsafe, unavailable, ambiguous and overlapping edits before writing", () => {
  const { plan, setBinding } = setup([a, a, s]);
  expect(() => plan([["swap", 0, "A", "S"]])).toThrow(KeyTargetError);
  for (const edit of [
    ["save"],
    ["bind", 0, 0, "BOOT"],
    ["bind", 2, 1, "KP Q"],
    ["bind", 0, "S", "KP A"],
    ["inertia", 2, "inertiaDecayPercent", 101],
    ["comboTimeoutMs", 0],
    ["macroTapMs", 2, true],
    ["combo", "new", { keyPositions: [0, 1], binding: "A", persist: true }],
  ])
    expect(() => plan([["bind", 0, 2, "KP LC+C"], edit])).toThrow();
  expect(setBinding).not.toHaveBeenCalled();
});
test("runtime and inertia plans force memory modes", async () => {
  const { keyboard, plan, setBinding } = setup();
  for (const edit of plan([
    ["bind", 0, "A", "KP LC+C"],
    ["combo", "new", { binding: "KP ESC", keyPositions: ["A", "S"] }],
    ["comboTimeoutMs", 75],
    ["macroTapMs", 40],
    ["tapdanceIntervalMs", 210],
    ["inertia", 2, "inertiaEnabled", false],
  ]))
    expect(await edit.run()).toBe(true);
  expect(setBinding).toHaveBeenCalledWith(7, 0, {
    behaviorId: 11,
    param1: 0x1070006,
    param2: 0,
  });
  expect(keyboard.combo.setCombo).toHaveBeenCalledWith(
    expect.objectContaining({ keyPositions: [0, 1] }),
    false,
  );
  expect(keyboard.combo.setTimeoutMs).toHaveBeenCalledWith(75, false);
  expect(keyboard.macro.setTapMs).toHaveBeenCalledWith(40, false);
  expect(keyboard.dance.saveInterval).toHaveBeenCalledWith(210, false);
  expect(keyboard.input?.setInertia).toHaveBeenCalledWith(
    2,
    "inertiaEnabled",
    false,
    WriteMode.WRITE_MODE_MEMORY,
  );
});
test("only readable public rows are included, preserving array indices and stable IDs", () => {
  const { keyboard } = setup();
  const row = Setting.create({
    key: "layer",
    meta: { confidentiality: 2, constraints: [{ layerId: {} }] },
    value: { int32Value: 7 },
  });
  const items = candidates(
    [
      row,
      { ...row, value: undefined, key: "hidden" },
      ...[0, 1].map((index) => ({
        ...row,
        value: { arrayValue: { index, size: 2, value: row.value } },
      })),
    ],
    keyboard,
  );
  expect(items).toHaveLength(3);
  expect(items[0].options).toEqual([7]);
  expect(() =>
    validatePlan({ message: "", changes: [{ id: 1, value: 0 }] }, items),
  ).toThrow();
  const [item] = candidates(
    [
      Setting.create({
        key: "binding",
        meta: { confidentiality: 2 },
        value: { behaviorValue: a },
      }),
    ],
    keyboard,
  );
  expect(
    validatePlan(
      { message: "", changes: [{ id: 0, value: "KP S" }] },
      [item],
      keyboard,
    ).changes[0].next,
  ).toEqual({ behaviorValue: s });
});

test("only confirmed writes advance the diff, including after a 413 retry", async () => {
  const { keyboard, plan } = setup();
  const chat = new AiConversation();
  const view = () => ({ keyboard: keyboardCatalog(keyboard)! });
  chat.user("subsystems", {}, "navigate");
  chat.assistant({
    message: "moving",
    operations: { tab: "keymap", continue: true },
  });
  const expected = chat.user("keymap", view(), "swap", true);
  expect(chat.compactPending()).toBe(true);
  const before = chat.messages[0].content;
  const edits = [
    ["swap", 0, "A", "S"],
    ["comboTimeoutMs", 80],
  ];
  const [swap] = plan(edits);
  expect(await swap.run()).toBe(true);
  swap.project(expected);
  chat.assistant({
    message: "ok",
    operations: { changes: [], edits },
    applied: [swap.description],
    notApplied: ["edits[1]"],
    error: "failed",
  });
  expect(chat.messages[0].content).toEqual(before);
  expect(JSON.parse(chat.messages[1].content)).not.toHaveProperty("applied");
  const live = view();
  live.keyboard.layers[0].keys = [
    [0, "S"],
    [1, "A"],
  ];
  chat.user("keymap", live, "check");
  expect(JSON.parse(chat.messages[2].content).patch).toEqual([]);
  chat.assistant({});
  chat.user("keymap", view(), "manual undo");
  expect(JSON.parse(chat.messages[4].content).patch).toEqual([
    ["set", ["keyboard", "layers", 0, "keys", 0, 1], "A"],
    ["set", ["keyboard", "layers", 0, "keys", 1, 1], "S"],
  ]);
});
test("projects resolved key labels and runtime fields without swallowing other changes", () => {
  const { keyboard, plan } = setup();
  const chat = new AiConversation();
  const initial = { keyboard: keyboardCatalog(keyboard)! };
  const expected = chat.user("keymap", initial, "edit");
  const edits = [
    ["bind", 0, "A", "KP S"],
    ["comboTimeoutMs", 75],
    ["macroTapMs", 40],
    ["tapdanceIntervalMs", 210],
  ];
  for (const write of plan(edits)) write.project(expected);
  chat.assistant({ operations: { changes: [], edits } });
  initial.keyboard.layers[0].keys[0][1] = "S";
  initial.keyboard.combo!.timeoutMs = 75;
  initial.keyboard.macro!.tapMs = 40;
  initial.keyboard.tapdance!.intervalMs = 210;
  initial.keyboard.layers[0].name = "manual";
  chat.user("keymap", initial, "next");
  expect(JSON.parse(chat.messages[2].content).patch).toEqual([
    ["set", ["keyboard", "layers", 0, "name"], "manual"],
  ]);
});

test("new transparent layers only need the allocated ID when the physical layout is shorter", () => {
  const { keyboard, plan } = setup();
  Object.assign(keyboard.keymap, {
    availableLayers: 1,
    maxLayerNameLength: 32,
  });
  keyboard.keymap.behaviors.set(35, {
    id: 35,
    displayName: "Transparent",
    metadata: [],
  });
  const catalog = keyboardCatalog(keyboard)!;
  catalog.positions = [{ x: 0, y: 0 }];
  const chat = new AiConversation();
  const view = chat.user("keymap", { keyboard: catalog }, "add");
  const edits = [["addLayer", "New"]];
  plan(edits)[0].project(view);
  chat.assistant({ operations: { edits, changes: [] } });
  const live = keyboard.keymap.keymap!;
  live.layers.push({
    ...live.layers[0],
    name: "New",
    id: 12,
    bindings: [{ behaviorId: 35, param1: 0, param2: 0 }],
  });
  keyboard.selectedLayerIndex = 1;
  keyboard.keymap.availableLayers = 0;
  const next = keyboardCatalog(keyboard)!;
  next.positions = catalog.positions;
  chat.user("keymap", { keyboard: next }, "check");
  expect(JSON.parse(chat.messages[2].content).patch).toEqual([
    ["set", ["keyboard", "layers", 1, "id"], 12],
  ]);
});
test("layer deletion keeps a valid selection, supports restore by ID and dispatches whole-editor save/discard only alone", async () => {
  const { keyboard: k, plan } = setup();
  k.selectLayer = jest.fn();
  k.hasUnsavedChanges = true;
  k.saveKeymap = jest.fn().mockResolvedValue(true);
  k.discardKeymap = jest.fn().mockResolvedValue(true);
  k.keymap.removedLayerIds = [3];
  k.keymap.restoreLayer = jest.fn().mockResolvedValue({ id: 3 });
  k.keymap.removeLayer = jest.fn().mockResolvedValue(true);
  expect(() => plan([["deleteLayer", 0]])).toThrow();
  expect(() => plan([["restoreLayer", 7]])).toThrow();
  k.keymap.keymap!.layers.push({
    ...k.keymap.keymap!.layers[0],
    id: 9,
    name: "Test",
  });
  k.selectedLayerIndex = 1;
  const view = { keyboard: keyboardCatalog(k)! };
  const [remove] = plan([["deleteLayer", 1]]);
  expect(remove.confirm).toBe(true);
  expect(await remove.run()).toBe(true);
  remove.project(view);
  expect(view.keyboard.removedLayerIds).toEqual([3, 9]);
  expect(k.selectLayer).toHaveBeenCalledWith(0);
  expect(await plan([["restoreLayer", 3]])[0].run()).toBe(true);
  expect(k.keymap.restoreLayer).toHaveBeenCalledWith(3, 2);
  for (const op of ["saveKeymap", "discardKeymap"]) {
    expect(() => plan([[op], ["selectLayer", 0]])).toThrow();
    const [w] = plan([[op]]);
    expect(w.confirm).toBe(true);
    expect(await w.run()).toBe(true);
  }
  expect(k.saveKeymap).toHaveBeenCalledTimes(1);
  expect(k.discardKeymap).toHaveBeenCalledTimes(1);
});
test("encoder edits use layer IDs, preserve tap duration and validate direction; explicit inertia save uses persist", async () => {
  const { keyboard: k, plan } = setup();
  k.encoders = {
    busy: false,
    sensors: [{ index: 1, name: "Dial" }],
    read: () => ({
      layer: 7,
      cwBinding: { ...a, tapMs: 25 },
      ccwBinding: undefined,
    }),
    write: jest.fn().mockResolvedValue(true),
  };
  expect(() => plan([["encoder", 1, 0, "bad", "KP S", null]])).toThrow();
  const [w] = plan([["encoder", 1, 0, "cw", "KP S", null]]);
  expect(w.confirm).toBe(true);
  await w.run();
  expect(k.encoders.write).toHaveBeenCalledWith(1, 7, "cwBinding", {
    ...s,
    tapMs: 25,
  });
  const [inertia] = plan([["persistInertia", 2, "inertiaEnabled", false]]);
  expect(inertia.confirm).toBe(true);
  await inertia.run();
  expect(k.input!.setInertia).toHaveBeenCalledWith(
    2,
    "inertiaEnabled",
    false,
    WriteMode.WRITE_MODE_PERSIST,
  );
});

test("creating or replacing macros requires review of the actual steps", () => {
  const { keyboard, plan } = setup();
  Object.assign(keyboard.macro, {
    maxNameLength: 30,
    maxMacroBytes: 512,
    macros: [{ slot: 1, name: "existing" }],
  });
  for (const target of ["new", 1]) {
    const [write] = plan([
      [
        "macro",
        target,
        [["down", "KP LCTRL"], "KP A", 100, ["up", "KP LCTRL"]],
      ],
    ]);
    expect(write.confirm).toBe(true);
    expect(write.confirmationDetails).toContain(
      'down "KP LCTRL" → tap "KP A" → 100 ms → up "KP LCTRL"',
    );
    expect(write.description).not.toContain("KP LCTRL");
  }
});
