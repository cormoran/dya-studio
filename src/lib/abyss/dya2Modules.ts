import { z } from "zod";
import * as layers from "../../proto/cormoran/default_layer/default_layer";
import * as detection from "../../proto/cormoran/os_detection/os_detection";
import * as sensor from "../../proto/cormoran/pmw3610/pmw3610";
import * as custom from "../../proto/cormoran/zmk/custom_settings/custom_settings";
import * as rip from "../../proto/zmk/runtime_input_processor/runtime_input_processor";
import * as activity from "../../proto/zmk/settings/core";

export type Dya2ModuleRpc = (
  id: string,
  payload: Uint8Array,
) => Promise<Uint8Array | undefined>;
export type Dya2ModuleNotify = (
  id: string,
  listener: (bytes: Uint8Array) => void,
) => () => void;
type IndexOf = (id: string) => number | undefined;
const DEFAULTS = "cormoran__default_layer";
const DETECTION = "cormoran__os_detection";
const PROCESSORS = "cormoran_rip";
const CUSTOM = "cormoran_custom_settings";
const LED = "cormoran__animation";
const PMW = "cormoran__pmw3610";
const ACTIVITY = "zmk__settings";
const int = (low: number, high: number) => z.int().min(low).max(high);
const u16 = int(0, 65535);
const scale = int(1, 32767);
const processor = z.object({
  scaleMultiplier: scale,
  scaleDivisor: scale,
  rotationDegrees: int(-360, 360),
  tempLayerEnabled: z.boolean(),
  tempLayerLayer: int(0, 11),
  tempLayerActivationDelayMs: u16,
  tempLayerDeactivationDelayMs: u16,
  activeLayers: int(0, 4095),
  axisSnapMode: z.union([z.literal(0), z.literal(1), z.literal(2)]),
  axisSnapThreshold: u16,
  axisSnapTimeoutMs: u16,
  xyToScrollEnabled: z.boolean(),
  xySwapEnabled: z.boolean(),
  xInvert: z.boolean(),
  yInvert: z.boolean(),
});
const animation = z.strictObject({
  enabled: z.boolean(),
  brightness_powered: int(0, 10),
  brightness_battery: int(0, 10),
  animation_powered: int(0, 1),
  animation_battery: z.literal(0),
});
const pmw = z.strictObject({
  cpi: int(200, 3200),
  swap_xy: z.boolean(),
  invert_x: z.boolean(),
  invert_y: z.boolean(),
  smart_algorithm: z.boolean(),
  report_interval_min_ms: int(0, 1000),
});
const power = z
  .strictObject({
    force_awake: z.boolean(),
    run_downshift_ms: u16,
    rest1_downshift_ms: z.uint32(),
    rest2_downshift_ms: z.uint32(),
    rest1_sample_ms: u16,
    rest2_sample_ms: u16,
    rest3_sample_ms: u16,
  })
  .partial();

// The pinned DYA2 ZMK processor defaults. Preserve changed inertia settings
// for inspection; an OS without this feature cannot claim a complete restore.
const inertia = z.object({
  inertiaIntervalMs: u16.default(20),
  inertiaThreshold: u16.default(12),
  inertiaWindowMs: u16.default(200),
  inertiaDecayPercent: u16.default(8),
  inertiaNormalMaxOutput: u16.default(0),
  inertiaFastThreshold: u16.default(20),
  inertiaFastOutputPercent: u16.default(200),
  inertiaEnabled: z.boolean().default(false),
});

// No firmware-local indices, device identifiers, detected OS, BLE names or bonds.
const modules = z.strictObject({
  // USB, followed by BLE slots in profile order, independent of endpoint numbering.
  endpointLayers: z.array(int(-2, 11)).min(1).max(6).optional(),
  osLayers: z.array(int(-1, 11)).length(6).optional(),
  bleOverrides: z.array(int(0, 6)).max(5).optional(),
  processors: z
    .strictObject({ mouse: processor.strict(), scroll: processor.strict() })
    .optional(),
  animation: animation.optional(),
  pmw: pmw.optional(),
  pmwPowerOverrides: power.optional(),
  inertiaOverrides: z
    .strictObject({ mouse: inertia.strict(), scroll: inertia.strict() })
    .partial()
    .optional(),
  activityOverrides: z
    .strictObject({ idleMs: z.uint32(), sleepMs: z.uint32() })
    .optional(),
});
export type Dya2Modules = z.infer<typeof modules>;
export function validateDya2Modules(value: unknown): Dya2Modules {
  return modules.parse(value);
}

/** ZMK declares these two per-host fields RPC_PERSONAL. */
export function publicDya2Modules(value: Dya2Modules): Dya2Modules {
  const result = validateDya2Modules(value);
  delete result.endpointLayers;
  delete result.bleOverrides;
  return result;
}

function requireValue<T>(value: T | undefined, section: string): T {
  if (value === undefined) throw new Error("DYA2 missing reply: " + section);
  return value;
}

function channel<Q, R extends { error?: { message: string } }>(
  rpc: Dya2ModuleRpc,
  id: string,
  codec: {
    Request: { encode(request: Q): { finish(): Uint8Array } };
    Response: { decode(payload: Uint8Array): R };
  },
) {
  return async (request: Q) => {
    const payload = requireValue(
      await rpc(id, codec.Request.encode(request).finish()),
      id,
    );
    const result = codec.Response.decode(payload);
    if (result.error) throw new Error(id + ": " + result.error.message);
    return result;
  };
}

function ordered<T>(items: T[], ordinal: (item: T) => number): T[] {
  const sorted = [...items].sort((a, b) => ordinal(a) - ordinal(b));
  if (sorted.some((item, i) => ordinal(item) !== i))
    throw new Error("DYA2 invalid profile indices");
  return sorted;
}

// Subscribe before dispatch: ZMK can send the first notification before the reply.
async function collect<T>(
  onNotify: Dya2ModuleNotify,
  id: string,
  read: (bytes: Uint8Array) => T | undefined,
  start: () => Promise<unknown>,
): Promise<T> {
  let complete!: (item: T | Error) => void;
  const ready = new Promise<T | Error>((resolve) => {
    complete = resolve;
  });
  const off = onNotify(id, (bytes) => {
    try {
      const result = read(bytes);
      if (result !== undefined) complete(result);
    } catch {
      complete(new Error("DYA2 invalid notification: " + id));
    }
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await start();
    timer = setTimeout(
      () => complete(new Error("DYA2 missing notification: " + id)),
      3000,
    );
    const result = await ready;
    if (result instanceof Error) throw result;
    return result;
  } finally {
    clearTimeout(timer);
    off();
  }
}

async function capture(
  rpc: Dya2ModuleRpc,
  indexOf: IndexOf,
  onNotify?: Dya2ModuleNotify,
) {
  const value: Dya2Modules = {};
  const endpointIds: number[] = [];
  const processorIds = new Map<string, number>();
  const unsaved = new Set<string>();
  let suffix = "";
  if (indexOf(DEFAULTS) !== undefined) {
    const reply = await channel(rpc, DEFAULTS, layers)({ getState: {} });
    const state = requireValue(reply.state, DEFAULTS);
    const endpoints = ordered(state.endpoints, (e) =>
      e.isUsb ? 0 : e.bleProfileIndex + 1,
    );
    endpointIds.push(...endpoints.map((e) => e.index));
    value.endpointLayers = endpoints.map((e) => e.value);
    value.osLayers = ordered(state.osLayers, (e) => e.os).map((e) => e.value);
  }
  if (indexOf(DETECTION) !== undefined) {
    const reply = await channel(rpc, DETECTION, detection)({ getState: {} });
    value.bleOverrides = ordered(
      requireValue(reply.state, DETECTION).bleProfiles,
      (p) => p.index,
    ).map((p) => (p.override === detection.Os.OS_UNKNOWN ? 0 : p.override));
  }
  if (indexOf(PROCESSORS) !== undefined) {
    const call = channel(rpc, PROCESSORS, rip);
    const info = new Map<string, rip.ProcessorInfo>();
    function add(p: rip.ProcessorInfo) {
      if ((p.name !== "mouse" && p.name !== "scroll") || p.id > 1)
        throw new Error("DYA2 incompatible input processor");
      processorIds.set(p.name, p.id);
      info.set(p.name, p);
      const edit = inertia.parse(p);
      if (JSON.stringify(edit) !== JSON.stringify(inertia.parse({}))) {
        value.inertiaOverrides ??= {};
        value.inertiaOverrides[p.name] = edit;
      }
    }
    if (onNotify) {
      // ZMK GetProcessor omits XY-to-scroll and XY-swap. Its list notifications include both.
      await collect(
        onNotify,
        PROCESSORS,
        (bytes) => {
          const p = rip.Notification.decode(bytes).processorChanged?.processor;
          if (p) add(p);
          return info.size === 2 ? true : undefined;
        },
        () => call({ listProcessors: {} }),
      );
    } else {
      for (const id of [0, 1])
        add(
          requireValue(
            (await call({ getProcessor: { id } })).getProcessor?.processor,
            PROCESSORS,
          ),
        );
    }
    if (new Set(processorIds.values()).size !== 2)
      throw new Error("DYA2 duplicate processor indices");
    value.processors = {
      mouse: processor.parse(info.get("mouse")),
      scroll: processor.parse(info.get("scroll")),
    };
  }
  if (indexOf(ACTIVITY) !== undefined) {
    const call = channel(rpc, ACTIVITY, activity);
    const { idleMs, sleepMs } = onNotify
      ? await collect(
          onNotify,
          ACTIVITY,
          (bytes) => {
            const state =
              activity.Notification.decode(bytes).activitySettings?.settings;
            return state?.source === 0 ? state : undefined;
          },
          () => call({ getAllActivitySettings: {} }),
        )
      : requireValue(
          (await call({ getActivitySettings: {} })).getActivitySettings
            ?.settings,
          ACTIVITY,
        );
    // DYA2 right.conf defaults. Preserve user overrides even if the target
    // firmware cannot apply them, so preflight can explain the mismatch.
    if (idleMs !== 30000 || sleepMs !== 1800000)
      value.activityOverrides = { idleMs, sleepMs };
  }
  const settings = channel(rpc, CUSTOM, custom);
  async function readSettings(
    id: string,
    keys: string[],
    suffix = "",
    overridesOnly = false,
  ) {
    const customSubsystemIndex = requireValue(indexOf(id), id);
    const output: Record<string, boolean | number> = {};
    for (const field of keys) {
      const key = field + suffix;
      const result = await settings({
        getSetting: {
          setting: { customSubsystemIndex, key },
          requireMeta: true,
          requireDefault: overridesOnly,
        },
      });
      const item = requireValue(result.getSetting?.setting, key);
      if (
        item.key !== key ||
        item.customSubsystemIndex !== customSubsystemIndex ||
        item.source !== 0 ||
        item.meta?.confidentiality !==
          custom.SettingConfidentiality.SETTING_CONFIDENTIALITY_RPC_PUBLIC
      )
        throw new Error("DYA2 unexpected or non-public setting: " + key);
      if (item.hasUnsavedValue) unsaved.add(key);
      const scalar = requireValue(
        item.value?.int32Value ?? item.value?.boolValue,
        key,
      );
      // ZMK emits defaultValue only for edits (including a false default).
      // Compare the scalar too if a provider always includes its defaults.
      const initial =
        item.defaultValue?.int32Value ?? item.defaultValue?.boolValue;
      if (!overridesOnly || (initial !== undefined && initial !== scalar))
        output[field] = scalar;
    }
    return output;
  }
  if (indexOf(CUSTOM) !== undefined) {
    if (indexOf(LED) !== undefined)
      value.animation = animation.parse(
        await readSettings(LED, Object.keys(animation.shape)),
      );
    if (indexOf(PMW) !== undefined) {
      const info = await channel(rpc, PMW, sensor)({ getInfo: { source: 0 } });
      const devices = requireValue(info.getInfo, PMW).devices;
      if (devices.length > 1)
        throw new Error("DYA2 expected one local PMW3610");
      const device = devices[0];
      if (device) {
        if (!device.settingsId)
          throw new Error("DYA2 missing PMW3610 settings ID");
        suffix = "@" + device.settingsId;
        value.pmw = pmw.parse(
          await readSettings(PMW, Object.keys(pmw.shape), suffix),
        );
        if (device.runtimeConfig?.runDownshiftMs) {
          const edits = await readSettings(
            PMW,
            Object.keys(power.shape),
            suffix,
            true,
          );
          if (Object.keys(edits).length)
            value.pmwPowerOverrides = power.parse(edits);
        }
      }
    }
  }
  return {
    value: validateDya2Modules(value),
    processorIds,
    unsaved,
    endpointIds,
    suffix,
  };
}
export async function readDya2Modules(
  rpc: Dya2ModuleRpc,
  indexOf: IndexOf,
  onNotify?: Dya2ModuleNotify,
): Promise<Dya2Modules> {
  return (await capture(rpc, indexOf, onNotify)).value;
}

export function checkDya2Modules(
  target: Dya2Modules,
  current: Dya2Modules,
): void {
  for (const section of Object.keys(target) as (keyof Dya2Modules)[]) {
    const expected = target[section];
    const actual = current[section];
    if (expected === undefined) continue;
    if (
      actual === undefined ||
      (Array.isArray(expected) &&
        Array.isArray(actual) &&
        expected.length > actual.length &&
        // Non-split ZMK can expose an extra BLE slot. Only an unused slot
        // may be omitted when restoring to a smaller profile table.
        expected
          .slice(actual.length)
          .some((value) => value !== (section === "endpointLayers" ? -1 : 0)))
    )
      throw new Error("DYA2 unsupported settings: " + section);
    if (
      (section === "activityOverrides" ||
        section === "pmwPowerOverrides" ||
        section === "inertiaOverrides") &&
      JSON.stringify(actual) !== JSON.stringify(expected)
    )
      throw new Error("DYA2 unsupported edits: " + section);
  }
}

export function verifyDya2Modules(
  target: Dya2Modules,
  actual: Dya2Modules,
): void {
  const expected = validateDya2Modules(target);
  const read = validateDya2Modules(actual);
  checkDya2Modules(expected, read);
  for (const key of Object.keys(expected) as (keyof Dya2Modules)[]) {
    const a = expected[key],
      b = read[key];
    if (
      JSON.stringify(
        Array.isArray(a) && Array.isArray(b) ? a.slice(0, b.length) : a,
      ) !==
      JSON.stringify(
        Array.isArray(a) && Array.isArray(b) ? b.slice(0, a.length) : b,
      )
    )
      throw new Error("DYA2 settings verification failed: " + key);
  }
}
type Processor = z.infer<typeof processor>;
function setters(
  id: number,
  p: Processor,
): Record<keyof Processor, rip.Request> {
  return {
    scaleMultiplier: { setScaleMultiplier: { id, value: p.scaleMultiplier } },
    scaleDivisor: { setScaleDivisor: { id, value: p.scaleDivisor } },
    rotationDegrees: { setRotation: { id, value: p.rotationDegrees } },
    tempLayerEnabled: {
      setTempLayerEnabled: { id, enabled: p.tempLayerEnabled },
    },
    tempLayerLayer: { setTempLayerLayer: { id, layer: p.tempLayerLayer } },
    tempLayerActivationDelayMs: {
      setTempLayerActivationDelay: {
        id,
        activationDelayMs: p.tempLayerActivationDelayMs,
      },
    },
    tempLayerDeactivationDelayMs: {
      setTempLayerDeactivationDelay: {
        id,
        deactivationDelayMs: p.tempLayerDeactivationDelayMs,
      },
    },
    activeLayers: { setActiveLayers: { id, layers: p.activeLayers } },
    axisSnapMode: { setAxisSnapMode: { id, mode: p.axisSnapMode } },
    axisSnapThreshold: {
      setAxisSnapThreshold: { id, threshold: p.axisSnapThreshold },
    },
    axisSnapTimeoutMs: {
      setAxisSnapTimeout: { id, timeoutMs: p.axisSnapTimeoutMs },
    },
    xyToScrollEnabled: {
      setXyToScrollEnabled: { id, enabled: p.xyToScrollEnabled },
    },
    xySwapEnabled: { setXySwapEnabled: { id, enabled: p.xySwapEnabled } },
    xInvert: { setXInvert: { id, invert: p.xInvert } },
    yInvert: { setYInvert: { id, invert: p.yInvert } },
  };
}

/** Only send validated typed setters. Never replay RPC payloads from a file. */
export async function writeDya2Modules(
  rpc: Dya2ModuleRpc,
  input: unknown,
  indexOf: IndexOf,
  onNotify?: Dya2ModuleNotify,
): Promise<void> {
  const target = validateDya2Modules(input);
  const {
    value: current,
    endpointIds,
    processorIds,
    unsaved,
    suffix,
  } = await capture(rpc, indexOf, onNotify);
  checkDya2Modules(target, current);
  const defaults = channel(rpc, DEFAULTS, layers);
  for (const [i, value] of (target.osLayers ?? []).entries()) {
    if (current.osLayers?.[i] === value) continue;
    requireValue(
      (await defaults({ setOsLayer: { os: i, value } })).state,
      DEFAULTS,
    );
  }
  for (const [i, value] of (target.endpointLayers ?? []).entries()) {
    if (i >= endpointIds.length || current.endpointLayers?.[i] === value)
      continue;
    requireValue(
      (
        await defaults({
          setEndpointLayer: { endpointIndex: endpointIds[i], value },
        })
      ).state,
      DEFAULTS,
    );
  }
  const os = channel(rpc, DETECTION, detection);
  for (const [profileIndex, override] of (
    target.bleOverrides ?? []
  ).entries()) {
    if (
      profileIndex >= (current.bleOverrides?.length ?? 0) ||
      current.bleOverrides?.[profileIndex] === override
    )
      continue;
    requireValue(
      (
        await os({
          setBleOverride: { profileIndex, os: override as detection.Os },
        })
      ).setBleOverride,
      DETECTION,
    );
  }
  const processorCall = channel(rpc, PROCESSORS, rip);
  if (target.processors && current.processors) {
    for (const name of ["mouse", "scroll"] as const) {
      const desired = target.processors[name];
      const requests = setters(
        requireValue(processorIds.get(name), name),
        desired,
      );
      // GetProcessor returns live values, including temporary overrides.
      // Saving the staged bank would leave temporary values uncommitted.
      // Reassert each field with the RPC default (persist). DYA OS writes
      // flash only when the saved field differs.
      for (const request of Object.values(requests)) {
        const reply = await processorCall(request);
        const op = Object.keys(request)[0] as keyof rip.Response;
        if (!reply[op]) throw new Error("DYA2 missing reply: " + op);
      }
    }
  }
  const settings = channel(rpc, CUSTOM, custom);
  for (const [keyspace, id, ending] of [
    ["animation", LED, ""],
    ["pmw", PMW, suffix],
  ] as const) {
    const actual: Record<string, boolean | number> | undefined =
      current[keyspace];
    for (const [field, next] of Object.entries(target[keyspace] ?? {})) {
      const key = field + ending;
      if (next === actual?.[field] && !unsaved.has(key)) continue;
      const result = await settings({
        writeSetting: {
          setting: { customSubsystemIndex: requireValue(indexOf(id), id), key },
          value:
            typeof next === "boolean"
              ? { boolValue: next }
              : { int32Value: next },
          mode: custom.SettingWriteMode.SETTING_WRITE_MODE_PERSIST,
        },
      });
      requireValue(result.status, key);
    }
  }
}
