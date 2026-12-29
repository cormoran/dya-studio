import { compareKeyboardHubKeymaps } from "../../../../node_modules/@keyboard-hub/adapter-common/src/schema/diff";
import { keyboardHubBindingToZmkStudio } from "../../../../node_modules/@keyboard-hub/adapter-zmk/src/export/keybindings/zmk-studio";
import { rawBehaviorNames } from "../../../../node_modules/@keyboard-hub/adapter-zmk/src/keybindings/known-raw";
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
// Cover the four stock slots, an edited hold/tap pair, an invalid slot, an
// ordinary key edit as a control, and a destination-only layer.
const key = (usage: number) => ({ type: "key", usagePage: "keyboard", usage });
const none = { type: "none" };
const dance = {
  index: 3,
  name: "Window",
  actions: [{ tap: key(5), tappingTermMs: 237 }, null],
};
const slots = [
  [0, 0],
  [1, 1],
  [2, 2],
  [3, 3],
  [3, 0],
];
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
        ...slots.map(([hold, tap]) => ({
          type: "raw",
          zmk: `&bt_sel_clear ${hold} ${tap}`,
        })),
        { type: "raw", zmk: "&bt_sel_clear 4 0" },
        { type: "output", action: "toggle" },
      ],
    },
  ],
};
const empty = zmk.layers[0].bindings.map(() => none);
const os = {
  keyboard: "dya2-right",
  layers: [
    { name: "Config", bindings: [key(30), ...empty.slice(1)] },
    { name: "Reserved 8", bindings: empty },
  ],
};
const behaviors: Parameters<typeof keyboardHubBindingToZmkStudio>[1] = new Map([
  [
    "BT Sel-Clear",
    {
      id: 21,
      displayName: "BT Sel-Clear",
      metadata: [
        {
          param1: [{ name: "Hold: clear", range: { min: 0, max: 3 } }],
          param2: [{ name: "Tap: select", range: { min: 0, max: 3 } }],
        },
      ],
    },
  ],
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
    const { writable, skipped } = splitWritableKeymapDiff(
      diff,
      rawBehaviorNames(behaviors.values()),
    );
    expect(writable.tapDanceChanges).toMatchObject([{ index: 3, to: dance }]);
    expect(writable.layerNameChanges).toMatchObject([
      { layerIndex: 0, to: "Edited" },
    ]);
    expect(skipped.bindingChanges).toMatchObject([
      { keyIndex: 8, to: { zmk: "&bt_sel_clear 4 0" } },
    ]);
    expect(writable.bindingChanges.map((c) => c.keyIndex)).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7, 9,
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
    slots.forEach(([param1, param2], i) => {
      expect(encode(3 + i)).toEqual({ behaviorId: 21, param1, param2 });
    });
    expect(encode(8)).toEqual({ behaviorId: 19, param1: 0, param2: 0 });
  },
);
