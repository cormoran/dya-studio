import { keyboardHubKeymapSchema } from "@keyboard-hub/schema";
import { loadFastKeymap } from "../../fastKeymap";
import { KEYMAP_SCHEMA, parseSharedKeymap } from "../keymapSharing";
import {
  embedBackup,
  extractBackup,
  withoutBackup,
  planRestore,
  type Device,
  type Backup,
} from "../dya2Migration";
jest.mock("../../fastKeymap", () => ({ loadFastKeymap: jest.fn() }));

const raw = { behaviorId: 32, param1: 0, param2: 2 };
const button = { behaviorId: 24, param1: 0, param2: 0 };
const empty = { behaviorId: 2, param1: 0, param2: 0 };
function scenario() {
  const source: Backup = {
    version: 1,
    layout: "DYA2 ANSI",
    behaviors: [
      { localId: 32, alias: "animtrig", displayName: "Animation trigger" },
      { localId: 40, alias: "none", displayName: "None" },
    ],
    layers: Array.from({ length: 8 }, (_, id) => ({
      id,
      name: "",
      bindings: Array.from({ length: 86 }, (_, p) =>
        id === 5 && p === 50 ? raw : { ...empty, behaviorId: 40 },
      ),
    })),
    runtime: {},
    settings: {},
  };
  const document = embedBackup(
    {
      $schema: KEYMAP_SCHEMA,
      keyboard: "dya2",
      name: "backup",
      layers: source.layers.map((l) => ({
        name: "Base",
        bindings: l.bindings.map(() => ({ type: "none" })),
      })),
    },
    source,
  );
  const model = {
    layouts: [{ name: source.layout }],
    activeLayoutIndex: 0,
    maxLayerNameLength: 16,
    behaviors: [
      { localId: 24, alias: "led_layer", displayName: "Layer LED" },
      { localId: 2, alias: "none", displayName: "None" },
      { localId: 19, alias: "out_tog", displayName: "USB/BLE" },
    ],
    layers: Array.from({ length: 12 }, (_, id) => ({
      id,
      name: id === 0 ? "Base" : "",
      bindings: Array.from({ length: 86 }, () => ({ ...empty })),
    })),
  };
  (loadFastKeymap as jest.Mock).mockResolvedValue(model);
  const key = jest.fn(async (req: Parameters<Device["key"]>[0]) => {
    if (req.checkUnsavedChanges) return { checkUnsavedChanges: false };
    if (req.setLayerProps) {
      model.layers[req.setLayerProps.layerId].name = req.setLayerProps.name;
      return { setLayerProps: 0 };
    }
    if (req.setLayerBinding) {
      const { layerId, keyPosition, binding } = req.setLayerBinding;
      model.layers[layerId].bindings[keyPosition] = binding!;
      return { setLayerBinding: 0 };
    }
    return { saveChanges: { ok: true } };
  });
  const device: Device = {
    key,
    fast: jest.fn(),
    rpc: jest.fn(),
    ids: [],
    indexOf: () => undefined,
  };
  return { source, document, model, device, key };
}
it.each(["file", "Abyss"])(
  "restores native actions and explicit empty names via %s",
  async (route) => {
    const { source, document, model, device, key } = scenario();
    const data = JSON.parse(JSON.stringify(document));
    const backup = extractBackup(
      parseSharedKeymap(
        route === "file" ? data : keyboardHubKeymapSchema.parse(data),
      ),
    )!;
    expect(backup).toEqual(source);
    const run = await planRestore(device, backup);
    expect(key.mock.calls).toEqual([[{ checkUnsavedChanges: true }]]);
    await run();
    expect(model.layers[0].name).toBe("");
    expect(model.layers[5].bindings[50]).toEqual(button);
    expect(key).toHaveBeenCalledWith({ saveChanges: true });
  },
);
it("rejects an invalid snapshot, unknown actions and out-of-budget names before writing", async () => {
  const { source, device, key, document } = scenario();
  source.layers[0].bindings[0].behaviorId = 404;
  await expect(planRestore(device, source)).rejects.toThrow(/404/);
  source.layers[0].bindings[0].behaviorId = 40;
  for (const name of ["abc\0", "あいうえおか"]) {
    source.layers[0].name = name;
    await expect(planRestore(device, source)).rejects.toThrow(/name/);
  }
  source.layers[0].bindings.pop();
  expect(() => extractBackup(document)).toThrow(/backup/);
  expect(key.mock.calls.every(([req]) => req.checkUnsavedChanges)).toBe(true);
});
it("does not report success on a stale readback", async () => {
  const { source, device, model } = scenario();
  const run = await planRestore(device, source);
  (loadFastKeymap as jest.Mock).mockResolvedValue({
    ...model,
    layers: model.layers.map((layer) => ({
      ...layer,
      bindings: [...layer.bindings],
    })),
  });
  await expect(run()).rejects.toThrow(/readback/);
});
it("recognizes the unavailable split LED trio in a non-split ZMK snapshot only at its original positions", async () => {
  const { source, device, model } = scenario();
  source.behaviors = source.behaviors.filter((b) => b.alias !== "animtrig");
  model.behaviors.push(
    { localId: 22, alias: "led_bat", displayName: "Battery" },
    { localId: 23, alias: "led_link", displayName: "Link LED" },
  );
  for (let i = 0; i < 3; i++)
    source.layers[5].bindings[48 + i] = {
      behaviorId: 65535,
      param1: 0,
      param2: i,
    };
  await (
    await planRestore(device, source)
  )();
  expect(
    model.layers[5].bindings.slice(48, 51).map((b) => b.behaviorId),
  ).toEqual([22, 23, 24]);
  source.layers[5].bindings[49].param2 = 0;
  await expect(planRestore(device, source)).rejects.toThrow("65535");
});

it("pairs the native snapshot and visible keymap across JSON ordering, metadata and optional fields", () => {
  const { source, document } = scenario();
  const preview = withoutBackup(document);
  const ordinary = { name: "PMW", type: "custom", values: [] };
  const paired = embedBackup(
    { ...preview, modules: [ordinary], macros: undefined },
    source,
  );
  const serialized = JSON.parse(JSON.stringify(paired));
  serialized.name = "another name";
  serialized.description = "renamed";
  serialized.modules[1].name = "Renamed module";
  expect(withoutBackup(serialized).modules).toEqual([ordinary]);
  serialized.layers[0] = {
    bindings: serialized.layers[0].bindings,
    name: "Base",
  };
  serialized.modules[0] = { values: [], type: "custom", name: "PMW" };
  expect(extractBackup(keyboardHubKeymapSchema.parse(serialized))).toEqual(
    source,
  );
  const stripped = withoutBackup(paired);
  expect(stripped.modules).toEqual([ordinary]);
  expect(extractBackup(stripped)).toBeUndefined();
  expect(withoutBackup(stripped)).toBe(stripped);
  expect(extractBackup(embedBackup(paired, source))).toEqual(source);
});
it("rejects a changed preview or native snapshot before restore", () => {
  const { source, document } = scenario();
  const stale = /no longer match/;
  for (const field of ["combos", "macros"]) {
    expect(() => extractBackup({ ...document, [field]: [] })).toThrow(stale);
  }
  expect(() =>
    extractBackup({
      ...document,
      modules: [{ name: "another module" }, ...document.modules!],
    }),
  ).toThrow(stale);
  document.layers[1].bindings[2] = { type: "trans" };
  expect(() => extractBackup(document)).toThrow(stale);
  const refreshed = embedBackup(document, source);
  source.layers[1].name = "Modified";
  expect(() => extractBackup(refreshed)).toThrow(stale);
});
