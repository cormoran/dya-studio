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

// Reduced DYA2 Config layer from split ZMK and DYA OS 5da3815.
// Positions 18 and 22 are the stock BT and output bindings. Include an
// ordinary key edit as a control, and a destination-only layer.
const key = (usage: number) => ({ type: "key", usagePage: "keyboard", usage });
const none = { type: "none" };
const zmk = {
  keyboard: "dya2",
  name: "DYA2 ZMK import",
  layers: [
    {
      name: "Edited",
      bindings: [
        key(4),
        { type: "raw", zmk: "&bt_sel_clear 0 0", label: "BT Sel-Clear NO NO" },
        { type: "output", action: "toggle" },
      ],
    },
  ],
};
const os = {
  keyboard: "dya2-right",
  layers: [
    { name: "Config", bindings: [key(30), none, none] },
    { name: "Reserved 8", bindings: [none, none, none] },
  ],
};
const behaviors = new Map([
  ["Key Press", { id: 1, displayName: "Key Press", metadata: [] }],
  ["USB/BLE", { id: 19, displayName: "USB/BLE", metadata: [] }],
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
    const { writable, skipped } = splitWritableKeymapDiff(diff);
    expect(writable.layerNameChanges).toMatchObject([
      { layerIndex: 0, to: "Edited" },
    ]);
    expect(skipped.bindingChanges).toMatchObject([
      { keyIndex: 1, to: zmk.layers[0].bindings[1] },
    ]);
    expect(writable.bindingChanges.map((c) => c.keyIndex)).toEqual([0, 2]);
    const encode = (index: number) =>
      keyboardHubBindingToZmkStudio(
        writable.bindingChanges[index].to as Parameters<
          typeof keyboardHubBindingToZmkStudio
        >[0],
        behaviors,
      );
    expect(encode(0)).toMatchObject({ behaviorId: 1, param1: 0x70004 });
    // Characterize the observed failure separately from Studio's raw skip.
    expect(() => encode(1)).toThrow(
      "ZMK behavior is unavailable: Output Selection.",
    );
  },
);
