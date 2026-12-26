import { translate, type Language } from "../i18n/translations";
import { firmwarePromptText } from "./firmwarePromptText";

export const firmwareFeatures = [
  { id: "keymap", label: "Keymap", guide: "level-1" },
  {
    id: "encoder",
    label: "Rotary Encoder Configuration",
    module: "zmk-behavior-runtime-sensor-rotate",
    scope: "only for hardware with a rotary encoder",
  },
  { id: "combos", label: "Combos", module: "zmk-feature-runtime-combo" },
  { id: "macros", label: "Macros", module: "zmk-feature-runtime-macro" },
  {
    id: "tapdances",
    label: "Tapdances",
    module: "zmk-feature-runtime-tapdance",
  },
  {
    id: "stream",
    label: "Keypress Preview",
    module: "zmk-feature-input-stream",
  },
  {
    id: "layout",
    label: "Physical Layout Module Preview",
    module: "zmk-feature-module-physical-layout",
  },
  {
    id: "processors",
    label: "Input Processor Settings",
    module: "zmk-module-runtime-input-processor",
    scope:
      "only for supported pointing hardware; include inertia where supported",
  },
  {
    id: "pmw3610",
    label: "PMW3610 Settings and Diagnostics",
    module: "zmk-driver-pmw3610-with-custom-studio-rpc",
    scope: "only for an existing PMW3610 sensor",
  },
  {
    id: "ble",
    label: "BLE Profile Management",
    module: "zmk-module-ble-management",
    scope: "only for BLE-capable hardware",
  },
  {
    id: "layers",
    label: "Default Layers",
    module: "zmk-feature-default-layer",
  },
  { id: "os", label: "OS Detection", module: "zmk-feature-os-detection" },
  { id: "sleep", label: "Sleep Timeout", module: "zmk-module-settings-rpc" },
  {
    id: "settings",
    label: "Advanced Settings",
    module: "zmk-feature-custom-settings",
  },
  { id: "deviceInfo", label: "Device Info", module: "zmk-feature-device-info" },
  { id: "watchdog", label: "Watchdog", module: "zmk-feature-watchdog" },
  {
    id: "switches",
    label: "Key Switches",
    module: "zmk-feature-kscan-diagnostics",
  },
  { id: "devtool", label: "Stack Usage", module: "zmk-module-devtool" },
] satisfies {
  id: string;
  label: string;
  module?: string;
  guide?: string;
  scope?: string;
}[];

const officialRepositories: Record<string, string> = {
  dya2: "cormoran/zmk-keyboard-dya2",
  "dya2 jis": "cormoran/zmk-keyboard-dya2",
  "dya2 ansi": "cormoran/zmk-keyboard-dya2",
  "dya dash": "cormoran/zmk-keyboard-dya-dash",
  "dya dash arrow": "cormoran/zmk-keyboard-dya-dash",
  "dya dash kb": "cormoran/zmk-keyboard-dya-dash",
  "dya dash v3": "cormoran/zmk-keyboard-dya-dash",
  "halcyon kyria": "splitkb/zmk-halcyon-config",
  glove80: "moergo-sc/glove80-zmk-config-west",
  "glove 80": "moergo-sc/glove80-zmk-config-west",
  mona2: "sayu-hub/zmk-config-moNa2-v2",
  "mona2 v2": "sayu-hub/zmk-config-moNa2-v2",
  corne: "foostan/crkbd",
  lily58: "kata0510/Lily58",
  "lily58 pro": "kata0510/Lily58",
  sofle: "josefadamcik/SofleKeyboard",
  sweep: "davidphilipbarr/Sweep",
};

export function suggestFirmwareRepository(deviceName: string | undefined) {
  const name =
    deviceName
      ?.trim()
      .toLowerCase()
      .replace(/[\s_-]+/g, " ") ?? "";
  return Object.hasOwn(officialRepositories, name)
    ? `https://github.com/${officialRepositories[name]}`
    : "";
}

export function firmwareRepositoryUrl(input: string) {
  const match = input
    .trim()
    .match(/^https:\/\/github\.com\/([\w-]+\/[\w.-]+)\/?$/i);
  const repo = match?.[1].replace(/\.git$/i, "");
  return repo && !repo.endsWith("/.") && !repo.endsWith("/..")
    ? `https://github.com/${repo}`
    : "";
}

export function buildFirmwarePrompt(
  repository: string,
  deviceName: string | undefined,
  selectedIds: readonly string[],
  language: Language,
) {
  const features = firmwareFeatures
    .filter(({ id }) => selectedIds.includes(id))
    .map(({ label, module, guide, scope }) => {
      const reference = module
        ? `https://github.com/cormoran/${module}`
        : `https://studio.dya.cormoran.works/developer-guide/${guide}`;
      return `- ${translate(language, label)}${scope ? ` (${translate(language, scope)})` : ""}: ${reference}`;
    })
    .join("\n");
  return firmwarePromptText[language](
    repository,
    deviceName ? JSON.stringify(deviceName) : "",
    features,
  );
}
