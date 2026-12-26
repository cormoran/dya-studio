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
  language: string,
) {
  const features = firmwareFeatures
    .filter(({ id }) => selectedIds.includes(id))
    .map(({ label, module, guide, scope }) => {
      const reference = module
        ? `https://github.com/cormoran/${module}`
        : `https://studio.dya.cormoran.works/developer-guide/${guide}`;
      return `- ${label}${scope ? ` (${scope})` : ""}: ${reference}`;
    })
    .join("\n");
  const reportLanguage =
    language === "ja"
      ? "Japanese"
      : language === "zh"
        ? "Simplified Chinese"
        : "English";

  return `Build and return flashable ZMK firmware with support for the selected DYA Studio features. Run the work in this Codex Work / Claude Cowork cloud workspace and attach the resulting files.

Input repository: ${repository || "<your GitHub zmk-config repository URL>"}
Keyboard name reported by Studio (a hint only): ${JSON.stringify(deviceName || "unknown")}

Requested features:
${features || "- Select at least one feature."}

1. Inspect the input checkout, manifests, build matrix, keymap, Devicetree and documented board revisions. Identify the exact controller, board/shield, bootloader, split halves/dongle, transport, layout and installed hardware. The URL may be the author's official reference repository. If it has no usable ZMK config or the target hardware is ambiguous, find the vendor's authoritative config or ask the user for the exact target and their current config before producing UF2s. Use the workspace's authorized GitHub access for private repos and ask for a checkout if access is missing. Build the original config as a baseline where possible. Preserve pin assignments, layout, existing bindings, module dependencies, split topology, bootloader and flash partitions.

2. Create an adapted zmk-config based on https://github.com/cormoran/zmk-config-template. Use its manifest layout and build.yaml pattern, migrating the input config and any board/module metadata. Read https://studio.dya.cormoran.works/developer-guide and the selected modules' READMEs/Kconfig/devicetree bindings. Enable Studio with a physical layout, the appropriate transport snippet and a reachable &studio_unlock binding. Enable host-side Studio RPC on the host-facing target. When Custom Studio Protocol is needed, use a compatible cormoran/zmk main+dya revision and ensure the board dependencies remain compatible. Preserve existing features and add the selected ones where hardware supports them. Configure split relays when needed and report incompatible features and dependencies explicitly. Pin tested revisions and check the resolved manifest, generated .config and zephyr.dts for each target.

3. Set up an isolated Linux build workspace with Git, Python/venv and west, CMake, Ninja, devicetree compiler and the Zephyr SDK/toolchains matching the resolved ZMK revision. Use the template workflow's zmkfirmware/zmk-build-arm image when a container runtime is available. Otherwise use the matching Zephyr Linux setup and install the resolved Zephyr Python requirements in the venv. Add https://github.com/cormoran/zmk-west-commands to the manifest with import: true at a compatible pinned revision. From the adapted repo use the template's west init -l config, west update --narrow and west zephyr-export flow. Confirm the extension commands with west -h. Build every required physical target with west zmk-build -d build using explicit board, shield, snippet and artifact names in build.yaml. Check build logs, feature flags, partition addresses and RAM/flash usage.

4. Read https://github.com/cormoran/zmk-west-commands/blob/main/docs/renode-testing.md and use west zmk-renode-test with the zephyr/zmk.elf from each candidate build that produces the UF2. Use the documented Renode setup and the exact target's partition bounds/model where supported. Use --mode usb for Studio-over-USB, or --mode wired-split / ble-split with --peripheral-elf for split targets. Build the documented --host-elf for full BLE Studio tests where applicable (including BLE split). Assert boot, key input, Studio connection and RPC round trips. Reuse the module Renode tests and run west zmk-web-e2e for relevant DYA Studio flows where supported. Check selected subsystems, read/write and save/reboot readback where applicable, and peripheral-to-central input. Fix failures and rebuild/retest the final artifacts. If the exact hardware cannot run in Renode, report the precise gap and any representative or native_sim tests separately. Use west zmk-test for relevant module fixtures and west zmk-ble-test where applicable. Record commands, logs, coverage and any skipped/failed checks. Physical sensor, radio and hardware behavior still require a device check.

5. Deliver the actual build-generated UF2 files as downloadable workspace artifacts, labeled by exact target, hardware revision and role/side. Verify the UF2 family and address ranges against the documented bootloader and board. If the target lacks UF2 support or a build/compatibility blocker remains, report it instead of fabricating an artifact. Include the adapted zmk-config, resolved revisions, UF2 SHA-256 checksums, test results and flashing/rollback instructions in ${reportLanguage}. Keep the work local to this cloud workspace. Do not publish, push, flash or erase hardware settings. Warn that flashing is at the user's own risk, may damage the device, and is likely to erase saved settings such as keymaps, macros and BLE pairings. Tell the user to back up their settings and retain the original firmware before flashing.`;
}
