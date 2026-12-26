import {
  processorState,
  processorWrite,
  connectionState,
  connectionWrite,
  type AiTrackball,
  type AiConnection,
} from "../aiDevice";
import { parseResponse } from "../../../scripts/settingsAiPolicy";
import { diffState } from "../aiConversation";

function trackball() {
  const save = jest.fn().mockResolvedValue(true);
  const page = {
    selected: 4,
    reflect: jest.fn(),
    input: {
      isAvailable: true,
      layers: [{ id: 0 }, { id: 3 }],
      processors: [
        {
          id: 4,
          name: "pointer",
          scaleMultiplier: 2,
          scaleDivisor: 1,
          rotationDegrees: 0,
        },
      ],
      setScaling: save,
      setRotation: save,
      loadProcessors: jest.fn(),
    },
  } as unknown as AiTrackball;
  return { page, save };
}
test("processor writes preserve negative angles and fractional scaling, project confirmed writes and reload after missing ACK", async () => {
  const { page, save } = trackball();
  const baseline = processorState(page);
  for (const [field, value] of [
    ["scaling", 1.375],
    ["rotationDegrees", -30],
  ]) {
    const w = processorWrite(page, ["processor", 4, field, value]);
    expect(w.confirm).toBe(true);
    expect(await w.run()).toBe(true);
    w.project(baseline);
  }
  expect(save.mock.calls).toEqual([
    [4, 1375, 1000],
    [4, -30],
  ]);
  Object.assign(page.input.processors[0], {
    scaleMultiplier: 11,
    scaleDivisor: 8,
    rotationDegrees: -30,
  });
  expect(diffState(baseline, processorState(page))).toEqual([]);
  save.mockResolvedValueOnce(undefined);
  expect(
    await processorWrite(page, ["processor", 4, "rotationDegrees", 0]).run(),
  ).toBe(false);
  expect(page.input.loadProcessors).toHaveBeenCalled();
});
test.each([
  ["scaling", 0],
  ["scaling", 10.1],
  ["scaling", 0.0001],
  ["rotationDegrees", -181],
  ["tempLayerLayer", 1],
  ["activeLayers", 2],
  ["axisSnapMode", 3],
  ["axisSnapTimeoutMs", 601],
  ["xInvert", 1],
  ["constructor", true],
])("rejects invalid processor %s=%s", (field, value) => {
  const { page, save } = trackball();
  expect(() => processorWrite(page, ["processor", 4, field, value])).toThrow();
  expect(save).not.toHaveBeenCalled();
});
function connection() {
  const save = jest.fn().mockResolvedValue(true);
  const page = {
    ble: {
      isAvailable: true,
      outputPriority: 0,
      profiles: [
        { index: 2, name: "PC", address: "PRIVATE", isOpen: false },
        { index: 3, isOpen: true },
      ],
      setProfileName: save,
      setOutputPriority: save,
      unpairProfile: save,
      switchProfile: save,
    },
    defaults: {
      isAvailable: true,
      state: {
        endpoints: [{ index: 7, isUsb: false, bleProfileIndex: 2, value: 1 }],
        osLayers: [{ os: 1, value: 0 }],
        layerCount: 2,
      },
      setEndpointLayer: save,
      setOsLayer: save,
    },
    layerNames: ["Base", "Work"],
    os: {
      isAvailable: true,
      state: { bleProfiles: [{ index: 2, override: 0 }] },
      setBleOverride: save,
    },
  } as unknown as AiConnection;
  return { page, save };
}
test("connection catalog omits addresses and writes use distinct endpoint, OS and BLE indices", async () => {
  const { page, save } = connection();
  const state = { connection: connectionState(page) };
  expect(JSON.stringify(state)).not.toContain("PRIVATE");
  for (const e of [
    ["endpointLayer", 7, -2],
    ["osLayer", 1, 1],
    ["bleOs", 2, 2],
    ["profileName", 2, "Tablet"],
    ["priority", 1],
    ["switchProfile", 2],
    ["unpair", 2],
  ]) {
    const w = connectionWrite(page, e, "");
    expect(w.confirm).toBe(true);
    expect(await w.run()).toBe(true);
    w.project(state);
  }
  expect(save.mock.calls).toEqual([
    [7, -2],
    [1, 1],
    [2, 2],
    [2, "Tablet"],
    [1],
    [2],
    [2],
  ]);
  expect(state.connection.defaults?.endpoints[0].value).toBe(-2);
  expect(state.connection.profiles[0].isOpen).toBe(true);
});
test("rejects unpaired profile, invalid layer, wrong OS encoding, duplicate targets and cross-tab edits", () => {
  const { page } = connection();
  for (const e of [
    ["profileName", 3, "X"],
    ["unpair", 3],
    ["bleOs", 2, 1],
    ["endpointLayer", 2, 0],
    ["osLayer", 1, -2],
    ["endpointLayer", 7, 2],
    ["priority", 2],
  ])
    expect(() => connectionWrite(page, e, "")).toThrow();
  expect(() =>
    connectionWrite(page, ["profileName", 2, "new"], "BLE ３を変更"),
  ).toThrow();
  const parse = (
    edits: unknown[],
    tab: "trackball" | "keymap" | "connection" | "settings",
  ) => parseResponse({ reply: "ok", operations: { changes: [], edits } }, tab);
  expect(() =>
    parse(
      [
        ["processor", 4, "rotationDegrees", -40],
        ["processor", 4, "scaling", 1.5],
      ],
      "trackball",
    ),
  ).not.toThrow();
  expect(() => parse([["saveSection", 4]], "settings")).not.toThrow();
  expect(() =>
    parse(
      [
        ["saveSection", 4],
        ["discardSection", 4],
      ],
      "settings",
    ),
  ).toThrow();
  expect(() => parse([["priority", 1]], "keymap")).toThrow();
  expect(() => parse([["saveKeymap"]], "connection")).toThrow();
  expect(() =>
    parse(
      [
        ["inertia", 1, "inertiaEnabled", true],
        ["persistInertia", 1, "inertiaEnabled", false],
      ],
      "trackball",
    ),
  ).toThrow();
  expect(() =>
    parse(
      [
        ["unpair", 2],
        ["switchProfile", 3],
      ],
      "connection",
    ),
  ).toThrow();
});
