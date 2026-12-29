import * as layers from "../../../proto/cormoran/default_layer/default_layer";
import * as detection from "../../../proto/cormoran/os_detection/os_detection";
import * as sensor from "../../../proto/cormoran/pmw3610/pmw3610";
import * as custom from "../../../proto/cormoran/zmk/custom_settings/custom_settings";
import * as rip from "../../../proto/zmk/runtime_input_processor/runtime_input_processor";
import * as activity from "../../../proto/zmk/settings/core";
import {
  checkDya2Modules,
  readDya2Modules,
  publicDya2Modules,
  validateDya2Modules,
  writeDya2Modules,
  verifyDya2Modules,
  type Dya2ModuleNotify,
  type Dya2ModuleRpc,
} from "../dya2Modules";

const defaults = "cormoran__default_layer",
  os = "cormoran__os_detection";
function hosts(zmk: boolean) {
  const endpoints = [
    { index: zmk ? 1 : 0, isUsb: true, value: zmk ? -2 : 0 },
    { index: zmk ? 2 : 1, bleProfileIndex: 0, value: zmk ? 2 : -1 },
  ].reverse();
  const state = layers.StateResponse.create({
    endpoints,
    osLayers: Array.from({ length: 6 }, (_, os) => ({
      os,
      value: os === 4 && zmk ? 3 : -1,
    })),
  });
  const profiles = detection.StateResponse.create({
    bleProfiles: [
      {
        index: 0,
        bonded: true,
        connected: true,
        detected: 5,
        override: zmk ? 1 : 6,
        effective: 6,
      },
    ],
  });
  const rpc: Dya2ModuleRpc = async (id, bytes) => {
    if (id === defaults) {
      const { setEndpointLayer: e, setOsLayer: o } =
        layers.Request.decode(bytes);
      if (e)
        state.endpoints.find((p) => p.index === e.endpointIndex)!.value =
          e.value;
      if (o) state.osLayers[o.os].value = o.value;
      return layers.Response.encode({ state }).finish();
    }
    if (id === os) {
      const set = detection.Request.decode(bytes).setBleOverride;
      if (set) {
        profiles.bleProfiles[set.profileIndex].override = set.os;
        return detection.Response.encode({
          setBleOverride: { profile: profiles.bleProfiles[set.profileIndex] },
        }).finish();
      }
      return detection.Response.encode({ state: profiles }).finish();
    }
  };
  const index = (id: string) => ([defaults, os].includes(id) ? 0 : undefined);
  return { rpc, index };
}

it("matches USB and BLE slots by meaning, normalizes AUTO, and excludes host state", async () => {
  const zmk = hosts(true),
    target = hosts(false);
  const source = await readDya2Modules(zmk.rpc, zmk.index);
  expect(source).toEqual({
    endpointLayers: [-2, 2],
    osLayers: [-1, -1, -1, -1, 3, -1],
    bleOverrides: [0],
  });
  expect(publicDya2Modules(source)).toEqual({ osLayers: source.osLayers });
  expect(() => verifyDya2Modules(source, {})).toThrow("endpointLayers");
  await writeDya2Modules(
    target.rpc,
    JSON.parse(JSON.stringify(source)),
    target.index,
  );
  verifyDya2Modules(source, await readDya2Modules(target.rpc, target.index));
});

it("remaps sensor IDs, translates typed scalar PMW/LED writes, and enforces public metadata", async () => {
  const index = (id: string) =>
    [
      "cormoran_custom_settings",
      "cormoran__pmw3610",
      "cormoran__animation",
    ].includes(id)
      ? id === "cormoran__animation"
        ? 6
        : 3
      : undefined;
  const values: Record<string, number | boolean> = {
    enabled: false,
    brightness_powered: 4,
    brightness_battery: 0,
    animation_powered: 0,
    animation_battery: 0,
    cpi: 600,
    swap_xy: false,
    invert_x: true,
    invert_y: false,
    smart_algorithm: false,
    report_interval_min_ms: 12,
    force_awake: false,
    run_downshift_ms: 128,
    rest1_downshift_ms: 5000,
    rest2_downshift_ms: 10000,
    rest1_sample_ms: 20,
    rest2_sample_ms: 100,
    rest3_sample_ms: 500,
  };
  let suffix = "@beef";
  let personal = false;
  const writes: string[] = [];
  const rpc: Dya2ModuleRpc = async (id, payload) => {
    if (id === "cormoran__pmw3610")
      return sensor.Response.encode(
        sensor.Response.create({
          getInfo: {
            devices: [
              {
                settingsId: suffix.slice(1),
                runtimeConfig: {
                  runDownshiftMs: suffix === "@right" ? 0 : 128,
                },
              },
            ],
          },
        }),
      ).finish();
    const { getSetting, writeSetting } = custom.Request.decode(payload);
    const ref = (getSetting ?? writeSetting)!.setting!;
    const key = ref.key!;
    if (ref.customSubsystemIndex === 3) expect(key.endsWith(suffix)).toBe(true);
    const field = key.split("@")[0];
    if (writeSetting) {
      writes.push(key);
      expect(writeSetting.mode).toBe(1);
      values[field] =
        writeSetting.value?.boolValue ?? writeSetting.value!.int32Value!;
      return custom.Response.encode(
        custom.Response.create({ status: { affectedCount: 1 } }),
      ).finish();
    }
    const value = values[field];
    return custom.Response.encode(
      custom.Response.create({
        getSetting: {
          setting: {
            ...ref,
            hasUnsavedValue: field === "swap_xy",
            meta: { confidentiality: personal ? 1 : 2 },
            defaultValue:
              getSetting?.requireDefault &&
              field === "force_awake" &&
              value === true
                ? { boolValue: false }
                : undefined,
            value:
              typeof value === "number"
                ? { int32Value: value }
                : { boolValue: value },
          },
        },
      }),
    ).finish();
  };
  const source = await readDya2Modules(rpc, index);
  expect(source.pmw?.report_interval_min_ms).toBe(12);
  expect(source.pmwPowerOverrides).toBeUndefined();
  values.force_awake = true;
  const nondefault = await readDya2Modules(rpc, index);
  expect(nondefault.pmwPowerOverrides).toEqual({ force_awake: true });
  expect(() => checkDya2Modules(nondefault, source)).toThrow(
    "pmwPowerOverrides",
  );
  suffix = "@right";
  values.cpi = 1200;
  values.enabled = true;
  await writeDya2Modules(rpc, source, index);
  expect(values.cpi).toBe(600);
  expect(values.enabled).toBe(false);
  expect(writes).toEqual(["enabled", "cpi@right", "swap_xy@right"]);
  verifyDya2Modules(source, await readDya2Modules(rpc, index));
  personal = true;
  await expect(readDya2Modules(rpc, index)).rejects.toThrow("non-public");
});

it("captures pre-reply list notifications and restores exact 1/60 scrolling on a different processor ID", async () => {
  const index = (id: string) => (id === "cormoran_rip" ? 0 : undefined);
  let listener: ((bytes: Uint8Array) => void) | undefined;
  const notify: Dya2ModuleNotify = (_, callback) => {
    listener = callback;
    return () => {
      listener = undefined;
    };
  };
  const source: Dya2ModuleRpc = async () => {
    for (const [id, name] of ["scroll", "mouse"].entries()) {
      const message = rip.Notification.create({
        processorChanged: {
          processor: {
            id,
            name,
            xyToScrollEnabled: id === 0,
            xySwapEnabled: true,
            scaleMultiplier: 1,
            scaleDivisor: id === 0 ? 60 : 1,
          },
        },
      });
      listener!(rip.Notification.encode(message).finish());
    }
    return rip.Response.encode({ listProcessors: {} }).finish();
  };
  const backup = await readDya2Modules(source, index, notify);
  expect(listener).toBeUndefined();
  expect(backup.processors?.scroll.xyToScrollEnabled).toBe(true);
  const writes: rip.Request[] = [];
  const target: Dya2ModuleRpc = async (_, bytes) => {
    const req = rip.Request.decode(bytes);
    if (req.getProcessor) {
      const id = req.getProcessor.id;
      return rip.Response.encode(
        rip.Response.create({
          getProcessor: {
            processor: {
              id,
              name: id === 0 ? "mouse" : "scroll",
              scaleMultiplier: 1,
              scaleDivisor: 1,
              xySwapEnabled: true,
            },
          },
        }),
      ).finish();
    }
    writes.push(req);
    const op = Object.entries(req).find(([, value]) => value !== undefined)![0];
    return rip.Response.encode({ [op]: {} }).finish();
  };
  await writeDya2Modules(target, backup, index);
  expect(writes).toHaveLength(30);
  expect(writes).toEqual(
    expect.arrayContaining([
      { setXySwapEnabled: { id: 0, enabled: true } },
      { setScaleDivisor: { id: 1, value: 60 } },
      { setXyToScrollEnabled: { id: 1, enabled: true } },
    ]),
  );
});

it("preserves unsupported activity overrides, ignores peripheral reports and blocks before writing", async () => {
  let listener: ((bytes: Uint8Array) => void) | undefined;
  const notify: Dya2ModuleNotify = (_, callback) => {
    listener = callback;
    return () => {
      listener = undefined;
    };
  };
  const rpc: Dya2ModuleRpc = async () => {
    for (const source of [1, 0]) {
      listener!(
        activity.Notification.encode({
          activitySettings: {
            settings: { source, idleMs: 100 + source, sleepMs: 500 },
          },
        }).finish(),
      );
    }
    return activity.Response.encode({
      getAllActivitySettings: { requestSent: true },
    }).finish();
  };
  const backup = await readDya2Modules(
    rpc,
    (id) => (id === "zmk__settings" ? 1 : undefined),
    notify,
  );
  expect(backup).toEqual({ activityOverrides: { idleMs: 100, sleepMs: 500 } });
  expect(() => checkDya2Modules(backup, {})).toThrow("activityOverrides");
  expect(listener).toBeUndefined();
  const send = jest.fn();
  await expect(
    writeDya2Modules(send, { endpointLayers: [-3] }, () => 0),
  ).rejects.toThrow();
  expect(send).not.toHaveBeenCalled();
  expect(() => validateDya2Modules({ rawRegisterWrite: 1 })).toThrow();
});

it("retains all non-split ZMK slots in backups and only omits unused extra profiles", () => {
  const data = validateDya2Modules({
    endpointLayers: [1, 2, 3, 4, -1, -1],
    bleOverrides: [0, 1, 2, 3, 0],
  });
  const target = {
    endpointLayers: [1, 2, 3, 4, -1],
    bleOverrides: [0, 1, 2, 3],
  };
  verifyDya2Modules(data, target);
  expect(() =>
    checkDya2Modules({ ...data, endpointLayers: [1, 2, 3, 4, -1, 0] }, target),
  ).toThrow("endpointLayers");
  expect(() =>
    checkDya2Modules({ ...data, bleOverrides: [0, 1, 2, 3, 2] }, target),
  ).toThrow("bleOverrides");
});
