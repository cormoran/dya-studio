import { call_rpc } from "@zmkfirmware/zmk-studio-ts-client";
import { writeZmkKeymapDiff } from "../../../../node_modules/@keyboard-hub/adapter-zmk/src/export/keymap/zmk-keymap";

jest.mock("@zmkfirmware/zmk-studio-ts-client");
jest.mock("@keyboard-hub/adapter-common", () =>
  jest.requireActual(
    "../../../../node_modules/@keyboard-hub/adapter-common/src/index",
  ),
);

const call = jest.mocked(call_rpc);
const connection = {
  rpcConnection: {},
  state: { currentKeymap: { keyboard: "cline46", layers: [] } },
} as Parameters<typeof writeZmkKeymapDiff>[0];
const diff = {
  bindingChanges: [
    { layerIndex: 0, keyIndex: 0, to: { type: "key", usage: 4 } },
    { layerIndex: 0, keyIndex: 1, to: { type: "mouse_button", button: 2 } },
  ],
  layerNameChanges: [],
  comboChanges: [],
  macroChanges: [],
  moduleChanges: [],
} satisfies Parameters<typeof writeZmkKeymapDiff>[1];

beforeEach(() => call.mockReset());

function emulateFirmware(mouseBehaviorName?: string) {
  call.mockImplementation(async (rpcConnection, request) => {
    expect(rpcConnection).toBe(connection.rpcConnection);
    const response = { requestId: 0 };
    if (request.core?.getLockState) return response;
    if (request.keymap?.getKeymap) {
      return {
        ...response,
        keymap: {
          getKeymap: {
            layers: [{ id: 0, name: "Base", bindings: [] }],
            availableLayers: 1,
            maxLayerNameLength: 16,
          },
        },
      };
    }
    if (request.behaviors?.listAllBehaviors) {
      return {
        ...response,
        behaviors: {
          listAllBehaviors: { behaviors: mouseBehaviorName ? [1, 7] : [1] },
        },
      };
    }
    const behaviorId = request.behaviors?.getBehaviorDetails?.behaviorId;
    if (behaviorId !== undefined) {
      const mouse = behaviorId === 7;
      return {
        ...response,
        behaviors: {
          getBehaviorDetails: {
            id: behaviorId,
            displayName: mouse ? (mouseBehaviorName ?? "") : "Key Press",
            metadata: mouse
              ? [{ param1: [{ name: "MB2", constant: 2 }], param2: [] }]
              : [],
          },
        },
      };
    }
    if (request.keymap?.setLayerBinding) return response;
    if (request.keymap?.saveChanges)
      return { ...response, keymap: { saveChanges: { ok: true } } };
    throw new Error("Unexpected Studio RPC");
  });
}

it.each(["Mouse Key Press", "Mouse Button Press", "Mouse Button"])(
  "writes and saves mixed bindings when firmware reports %s",
  async (name) => {
    emulateFirmware(name);

    await writeZmkKeymapDiff(connection, diff);

    expect(call).toHaveBeenCalledWith(connection.rpcConnection, {
      keymap: {
        setLayerBinding: {
          layerId: 0,
          keyPosition: 0,
          binding: { behaviorId: 1, param1: 0x070004, param2: 0 },
        },
      },
    });
    expect(call).toHaveBeenCalledWith(connection.rpcConnection, {
      keymap: {
        setLayerBinding: {
          layerId: 0,
          keyPosition: 1,
          binding: { behaviorId: 7, param1: 2, param2: 0 },
        },
      },
    });
    expect(call).toHaveBeenLastCalledWith(connection.rpcConnection, {
      keymap: { saveChanges: true },
    });
  },
);

it("keeps the adapter error when firmware has no mouse behavior", async () => {
  emulateFirmware();

  await expect(writeZmkKeymapDiff(connection, diff)).rejects.toThrow(
    "ZMK behavior is unavailable: Mouse Button Press / Mouse Button.",
  );
  expect(
    call.mock.calls.some(
      ([, request]) =>
        request.keymap?.setLayerBinding || request.keymap?.saveChanges,
    ),
  ).toBe(false);
});
