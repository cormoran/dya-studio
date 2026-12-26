import { binding, label, type AiKeyboard } from "./aiKeyboard";
import {
  SettingConfidentiality,
  type Setting,
  type SettingValue,
} from "../proto/cormoran/zmk/custom_settings/custom_settings";

type Scalar = boolean | number | string;
type Candidate = {
  setting: Setting;
  current: Scalar;
  kind?: "binding";
  options?: Scalar[];
  optionLabels?: string[];
  min?: number;
  max?: number;
};

export function candidates(
  settings: Setting[],
  keyboard?: AiKeyboard,
): Candidate[] {
  const keymap = keyboard?.keymap;
  const result = new Map<string, Candidate>();
  for (const setting of settings) {
    const { meta, value, key, source, customSubsystemIndex } = setting;
    if (
      !value ||
      (value.arrayValue && value.arrayValue.index >= value.arrayValue.size) ||
      source === 0xffffffff ||
      meta?.confidentiality !==
        SettingConfidentiality.SETTING_CONFIDENTIALITY_RPC_PUBLIC ||
      meta.constraints.length > 1
    )
      continue;
    const scalar = value.arrayValue?.value ?? value;
    const current =
      scalar.behaviorValue && keyboard
        ? label(keyboard, scalar.behaviorValue)
        : (scalar.boolValue ?? scalar.int32Value ?? scalar.stringValue);
    if (current === undefined) continue;
    const constraint = meta.constraints[0];
    const item: Candidate = { setting, current };
    if (scalar.behaviorValue) {
      if (constraint || !keyboard) continue;
      item.kind = "binding";
    } else if (constraint?.options) {
      const values = constraint.options.values.map(
        (v) => v.boolValue ?? v.int32Value ?? v.stringValue,
      );
      if (
        !values.every(
          (v): v is Scalar => v !== undefined && typeof v === typeof current,
        ) ||
        !values.includes(current)
      )
        continue;
      item.options = values;
      if (constraint.options.labels.length === values.length)
        item.optionLabels = constraint.options.labels;
    } else if (
      constraint?.layerId &&
      keymap?.keymap &&
      typeof current === "number"
    ) {
      item.options = keymap.keymap.layers.map((layer) => layer.id);
      item.optionLabels = keymap.keymap.layers.map((layer) => layer.name);
    } else if (
      constraint?.behaviorId &&
      keymap?.behaviors.size &&
      typeof current === "number"
    ) {
      item.options = [...keymap.behaviors.keys()];
      item.optionLabels = [...keymap.behaviors.values()].map(
        (b) => b.displayName,
      );
    } else if (constraint?.range && typeof current === "number") {
      const min = constraint.range.min?.int32Value,
        max = constraint.range.max?.int32Value;
      if (min === undefined || max === undefined || min > max) continue;
      Object.assign(item, { min, max });
    } else if (constraint || typeof current !== "boolean") continue;
    result.set(
      JSON.stringify([
        customSubsystemIndex,
        key,
        source,
        value.arrayValue?.index,
      ]),
      item,
    );
  }
  return [...result.values()];
}

export function describe(items: Candidate[], names: string[]) {
  return items.map(({ setting, ...spec }, id) => ({
    id,
    subsystem: names[setting.customSubsystemIndex],
    key: setting.key,
    source: setting.source,
    index: setting.value?.arrayValue?.index,
    ...spec,
  }));
}

export function validatePlan(
  plan: unknown,
  items: Candidate[],
  keyboard?: AiKeyboard,
) {
  if (
    !plan ||
    typeof plan !== "object" ||
    !("message" in plan) ||
    typeof plan.message !== "string" ||
    plan.message.length > 1000 ||
    !("changes" in plan) ||
    !Array.isArray(plan.changes) ||
    plan.changes.length > 8
  )
    throw Error();
  const seen = new Set<number>();
  const changes = plan.changes
    .map((change, operationIndex) => {
      if (
        !change ||
        typeof change !== "object" ||
        Object.keys(change).length !== 2
      )
        throw Error();
      const { id, value } = change;
      const item = items[id];
      if (
        !Number.isInteger(id) ||
        !item ||
        seen.has(id) ||
        typeof value !== typeof item.current ||
        (item.options && !item.options.includes(value)) ||
        (typeof value === "number" &&
          (!Number.isInteger(value) ||
            value < (item.min ?? -2147483648) ||
            value > (item.max ?? 2147483647)))
      )
        throw Error();
      seen.add(id);
      const next: SettingValue =
        item.kind === "binding" && keyboard
          ? { behaviorValue: binding(keyboard, value) }
          : typeof value === "boolean"
            ? { boolValue: value }
            : typeof value === "number"
              ? { int32Value: value }
              : { stringValue: value };
      return { ...item, id, operationIndex, value, next };
    })
    .filter((change) => change.current !== change.value);
  return { message: plan.message, changes };
}
