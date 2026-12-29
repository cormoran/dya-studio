import { compareKeyboardHubKeymaps } from "../../../../node_modules/@keyboard-hub/adapter-common/src/schema/diff";
import { keyboardHubBindingToZmkStudio } from "../../../../node_modules/@keyboard-hub/adapter-zmk/src/export/keybindings/zmk-studio";
import { ALL_SECTIONS, buildNewExportData } from "../abyssExportPayload";
import { splitWritableKeymapDiff } from "../keymapApplyResult";
import {
  buildApplyTarget,
  KEYMAP_SCHEMA,
  parseSharedKeymap,
} from "../keymapSharing";

// Use the adapter's real action tables instead of Jest's empty diff stub.
jest.mock("@keyboard-hub/adapter-common", () =>
  jest.requireActual(
    "../../../../node_modules/@keyboard-hub/adapter-common/src/schema/keybinding-metadata",
  ),
);

jest.mock("@keyboard-hub/adapter-zmk", () =>
  jest.requireActual(
    "../../../../node_modules/@keyboard-hub/adapter-zmk/src/keybindings/known-raw",
  ),
);

// Reduced DYA2 Config layer from split ZMK and DYA OS.
// Positions 18 and 22 are the stock BT and output bindings. Include an
// ordinary key edit as a control, and a destination-only layer.
const key = (usage: number) => ({ type: "key", usagePage: "keyboard", usage });
const none = { type: "none" };
const dance = {
  index: 3,
  name: "Window",
  actions: [{ tap: key(5), tappingTermMs: 237 }, null],
};
const zmk = {
  tapDances: [dance],
  keyboard: "dya2",
  name: "DYA2 ZMK import",
  layers: [
    {
      name: "Edited",
      bindings: [
        key(4),
        { type: "tapDance", index: dance.index },
        { type: "raw", zmk: "&studio_unlock" },
        { type: "raw", zmk: "&bt_sel_clear 0 0", label: "BT Sel-Clear NO NO" },
        { type: "output", action: "toggle" },
      ],
    },
  ],
};
const os = {
  keyboard: "dya2-right",
  layers: [
    { name: "Config", bindings: [key(30), none, none, none, none] },
    { name: "Reserved 8", bindings: [none, none, none, none, none] },
  ],
};
const behaviors = new Map([
  ["Studio Unlock", { id: 27, displayName: "Studio Unlock", metadata: [] }],
  ["Tap Dance", { id: 28, displayName: "Tap Dance", metadata: [] }],
  ["Key Press", { id: 1, displayName: "Key Press", metadata: [] }],
  [
    "Output Selection",
    { id: 19, displayName: "Output Selection", metadata: [] },
  ],
]);

it.each(["file", "Abyss"])(
  "checks standard ZMK to DYA OS writeback via %s",
  (route) => {
    const exported =
      route === "file"
        ? { $schema: KEYMAP_SCHEMA, ...zmk }
        : buildNewExportData(zmk, ALL_SECTIONS, "Saved");
    const imported = parseSharedKeymap(JSON.parse(JSON.stringify(exported)));
    const target = buildApplyTarget(os, imported);
    expect(target.layers[1]).toEqual(os.layers[1]);
    const diff = compareKeyboardHubKeymaps(target as never, os as never);
    const { writable, skipped } = splitWritableKeymapDiff(diff, [
      ...behaviors.keys(),
    ]);
    expect(writable.tapDanceChanges).toMatchObject([{ index: 3, to: dance }]);
    expect(writable.layerNameChanges).toMatchObject([
      { layerIndex: 0, to: "Edited" },
    ]);
    expect(skipped.bindingChanges).toMatchObject([
      { keyIndex: 3, to: zmk.layers[0].bindings[3] },
    ]);
    expect(writable.bindingChanges.map((c) => c.keyIndex)).toEqual([
      0, 1, 2, 4,
    ]);
    const encode = (index: number) =>
      keyboardHubBindingToZmkStudio(
        writable.bindingChanges[index].to as Parameters<
          typeof keyboardHubBindingToZmkStudio
        >[0],
        behaviors,
      );
    expect(encode(0)).toMatchObject({ behaviorId: 1, param1: 0x70004 });
    expect(encode(1)).toEqual({ behaviorId: 28, param1: 3, param2: 0 });
    expect(encode(2)).toEqual({ behaviorId: 27, param1: 0, param2: 0 });
    expect(encode(3)).toEqual({ behaviorId: 19, param1: 0, param2: 0 });
  },
);
