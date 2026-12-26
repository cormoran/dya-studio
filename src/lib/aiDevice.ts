import type { UseBLEProfilesReturn } from "../hooks/useBLEProfiles";
import type { UseDefaultLayerReturn } from "../hooks/useDefaultLayer";
import type { UseOsDetectionReturn } from "../hooks/useOsDetection";
import type { UseRuntimeInputProcessorReturn } from "../hooks/useRuntimeInputProcessor";
import type { Write } from "./aiKeyboard";
import { osLabel, zmkOsToProtoOs, ZMK_OS_VALUES } from "./osDetection";

export type AiTrackball = {
  input: UseRuntimeInputProcessorReturn;
  selected?: number;
  busy: boolean;
  reflect: (id: number, field: string, value: number | boolean) => void;
};
export type AiConnection = {
  ble: UseBLEProfilesReturn;
  defaults: UseDefaultLayerReturn;
  os: UseOsDetectionReturn;
  layerNames: string[];
  busy: boolean;
};
export type AiPages = {
  trackball: React.RefObject<AiTrackball | null>;
  connection: React.RefObject<AiConnection | null>;
};

export function processorState({ input, selected }: AiTrackball) {
  return {
    selectedProcessor: selected,
    layers: input.layers,
    processors: input.processors.map((p) => ({
      id: p.id,
      name: p.name,
      scaling: p.scaleMultiplier / p.scaleDivisor,
      rotationDegrees: p.rotationDegrees,
      activeLayers: p.activeLayers >>> 0,
      tempLayerEnabled: p.tempLayerEnabled,
      tempLayerLayer: p.tempLayerLayer,
      tempLayerActivationDelayMs: p.tempLayerActivationDelayMs,
      tempLayerDeactivationDelayMs: p.tempLayerDeactivationDelayMs,
      axisSnapMode: p.axisSnapMode,
      axisSnapThreshold: p.axisSnapThreshold,
      axisSnapTimeoutMs: p.axisSnapTimeoutMs,
      xInvert: p.xInvert,
      yInvert: p.yInvert,
      xyToScrollEnabled: p.xyToScrollEnabled,
      xySwapEnabled: p.xySwapEnabled,
    })),
  };
}
export type ProcessorState = ReturnType<
  typeof processorState
>["processors"][number];
export function connectionState({
  ble,
  defaults,
  os,
  layerNames,
}: AiConnection) {
  const state = defaults.isAvailable ? defaults.state : null;
  return {
    profiles: ble.isAvailable
      ? ble.profiles.map(({ index, name, isActive, isOpen, isConnected }) => ({
          index,
          label: "BLE " + index,
          name,
          isActive,
          isOpen,
          isConnected,
        }))
      : [],
    priority: ble.isAvailable ? ble.outputPriority : null,
    detection: os.isAvailable ? os.state : null,
    defaults: state
      ? { ...state, layerNames: layerNames.slice(0, state.layerCount) }
      : null,
  };
}
export type ConnectionState = ReturnType<typeof connectionState>;
function check(test: unknown): asserts test {
  if (!test) throw Error();
}
export function processorWrite(page: AiTrackball, edit: unknown[]): Write {
  const [, id, key, value] = edit;
  const { input } = page;
  const processor = input.processors.find((p) => p.id === id);
  check(
    processor &&
      input.isAvailable &&
      edit.length === 4 &&
      typeof id === "number" &&
      typeof key === "string",
  );
  const bool = (fn: (id: number, v: boolean) => Promise<boolean | void>) => {
    check(typeof value === "boolean");
    return () => fn(id, value);
  };
  const num = (
    fn: (id: number, v: number) => Promise<boolean | void>,
    max: number,
    min = 0,
  ) => {
    check(
      typeof value === "number" &&
        Number.isInteger(value) &&
        value >= min &&
        value <= max,
    );
    return () => fn(id, value);
  };
  let apply: () => Promise<boolean | void>;
  switch (key) {
    case "scaling": {
      check(
        typeof value === "number" &&
          value >= 0.01 &&
          value <= 10 &&
          Math.round(value * 1000) / 1000 === value,
      );
      apply = () => input.setScaling(id, Math.round(value * 1000), 1000);
      break;
    }
    case "rotationDegrees":
      apply = num(input.setRotation, 180, -180);
      break;
    case "tempLayerEnabled":
      apply = bool(input.setTempLayerEnabled);
      break;
    case "tempLayerLayer":
      check(input.layers.some((l) => l.id === value));
      apply = num(input.setTempLayerLayer, 255);
      break;
    case "tempLayerActivationDelayMs":
      apply = num(input.setTempLayerActivationDelay, 1000);
      break;
    case "tempLayerDeactivationDelayMs":
      apply = num(input.setTempLayerDeactivationDelay, 2000);
      break;
    case "activeLayers": {
      const mask = input.layers.reduce(
        (bits, l) => (l.id >= 0 && l.id < 32 ? bits | (1 << l.id) : bits),
        0,
      );
      check(typeof value === "number" && !(value & ~mask));
      apply = num(input.setActiveLayers, 0xffffffff);
      break;
    }
    case "axisSnapMode":
      check(value === 0 || value === 1 || value === 2);
      apply = () => input.setAxisSnapMode(id, value);
      break;
    case "axisSnapThreshold":
      apply = num(input.setAxisSnapThreshold, 1000);
      break;
    case "axisSnapTimeoutMs":
      apply = num(input.setAxisSnapTimeout, 600);
      break;
    case "xInvert":
      apply = bool(input.setXInvert);
      break;
    case "yInvert":
      apply = bool(input.setYInvert);
      break;
    case "xyToScrollEnabled":
      apply = bool(input.setXyToScrollEnabled);
      break;
    case "xySwapEnabled":
      apply = bool(input.setXySwapEnabled);
      break;
    default:
      throw Error();
  }
  check(typeof value === "boolean" || typeof value === "number");
  return {
    confirm: true,
    description: processor.name + " #" + id + " / " + key + " → " + value,
    run: async () => {
      if (!(await apply())) {
        await input.loadProcessors();
        return false;
      }
      page.reflect(id, key, value);
      return true;
    },
    project: ({ processors }) => {
      Object.assign(processors!.find((p) => p.id === id)!, { [key]: value });
    },
  };
}

export function connectionWrite(
  page: AiConnection,
  edit: unknown[],
  request: string,
): Write {
  const [op, id, value] = edit;
  const { ble, defaults, os } = page;
  const state = connectionState(page);
  const profile = state.profiles.find((p) => p.index === id);
  check(typeof id === "number" && Number.isInteger(id) && id >= 0);
  // BLE numbers printed on connection cards are literal zero-based IDs.
  const explicit = new Set(
    Array.from(
      request
        .normalize("NFKC")
        .matchAll(
          /(?:BLE|Bluetooth)\s*(?:profile|プロファイル)?\s*#?\s*(\d+)(?![\d.])/gi,
        ),
      (m) => Number(m[1]),
    ),
  );
  const target =
    op === "endpointLayer"
      ? state.defaults?.endpoints.find((e) => e.index === id && !e.isUsb)
          ?.bleProfileIndex
      : op === "priority" || op === "osLayer"
        ? undefined
        : id;
  if (target !== undefined && explicit.size && !explicit.has(target))
    throw Error();
  function write(
    description: string,
    apply: () => Promise<boolean | void>,
    project: (c: ConnectionState) => void,
  ): Write {
    return {
      confirm: true,
      description,
      run: async () => (await apply()) === true,
      project: ({ connection }) => project(connection!),
    };
  }
  switch (op) {
    case "priority":
      check(
        edit.length === 2 && state.priority !== null && (id === 0 || id === 1),
      );
      return write(
        "Output → " + (id ? "BLE" : "USB"),
        () => ble.setOutputPriority(id),
        (c) => {
          c.priority = id;
        },
      );
    case "switchProfile":
      check(edit.length === 2 && profile && !profile.isActive);
      return write(
        "Switch → BLE " + id,
        () => ble.switchProfile(id),
        (c) => {
          for (const p of c.profiles) p.isActive = p.index === id;
        },
      );
    case "unpair":
      check(edit.length === 2 && profile && !profile.isOpen);
      return write(
        "Unpair BLE " + id + " " + profile.name,
        () => ble.unpairProfile(id),
        (c) => {
          const p = c.profiles.find((p) => p.index === id)!;
          p.isOpen = true;
          p.isConnected = false;
        },
      );
    case "profileName":
      check(
        edit.length === 3 &&
          profile &&
          !profile.isOpen &&
          typeof value === "string" &&
          value.length <= 31 &&
          value.trim() &&
          !/\p{Cc}/u.test(value),
      );
      return write(
        "BLE " + id + " " + profile.name + " → " + value,
        () => ble.setProfileName(id, value),
        (c) => {
          c.profiles.find((p) => p.index === id)!.name = value;
        },
      );
    case "bleOs":
      check(
        edit.length === 3 &&
          profile &&
          !profile.isOpen &&
          state.detection?.bleProfiles.some((p) => p.index === id) &&
          (value === 0 ||
            value === 2 ||
            value === 3 ||
            value === 4 ||
            value === 5 ||
            value === 6),
      );
      return write(
        "BLE " + id + " OS → " + osLabel(value),
        () => os.setBleOverride(id, value),
        (c) => {
          c.detection!.bleProfiles.find((p) => p.index === id)!.override =
            value;
        },
      );
    case "endpointLayer":
    case "osLayer": {
      const d = state.defaults;
      check(
        edit.length === 3 &&
          d &&
          typeof value === "number" &&
          Number.isInteger(value) &&
          value < d.layerCount &&
          value >= (op === "osLayer" ? -1 : -2),
      );
      const label =
        value === -2 ? "Follow OS" : value === -1 ? "Unset" : "Layer " + value;
      if (op === "endpointLayer") {
        const endpoint = d.endpoints.find((e) => e.index === id);
        check(endpoint);
        return write(
          (endpoint.isUsb ? "USB" : "BLE " + endpoint.bleProfileIndex) +
            " → " +
            label,
          () => defaults.setEndpointLayer(id, value),
          (c) => {
            c.defaults!.endpoints.find((e) => e.index === id)!.value = value;
          },
        );
      }
      check(ZMK_OS_VALUES.includes(id));
      return write(
        osLabel(zmkOsToProtoOs(id)) + " → " + label,
        () => defaults.setOsLayer(id, value),
        (c) => {
          const rows = c.defaults!.osLayers;
          const row = rows.find((o) => o.os === id);
          if (row) row.value = value;
          else rows.push({ os: id, value });
        },
      );
    }
    default:
      throw Error();
  }
}
