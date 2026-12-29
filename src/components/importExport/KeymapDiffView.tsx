/**
 * Shows exactly what a write would change.
 *
 * Designed for the large case: replacing a full keymap is several hundred
 * binding rows, and a flat list of those is unreadable. Changes are grouped
 * into one collapsible card per layer so a collapsed card still says how much
 * it contains, and the row list is capped until the user asks for all of it.
 */
import { splitWritableKeymapDiff } from "../../lib/abyss/keymapApplyResult";
import { isEmptyDiff } from "../../lib/abyss/abyssDiff";
import { IconAdjustments } from "@tabler/icons-react";
import { useState } from "react";
import { useLanguage } from "../../hooks/useLanguage";
import { useSharedBindingLabel } from "../../hooks/useSharedBindingLabel";
import { ModuleChangeDetails } from "./ModuleChangeDetails";
import { SectionCard } from "../troubleshooting/SectionCard";
import {
  BINDING_ROW_LIMIT,
  countDiff,
  groupByLayer,
  type CollectionChange,
  type KeymapDiff,
  type LayerDiff,
} from "../../lib/abyss/abyssDiff";

function Chip({ label, count }: { label: string; count: number }) {
  if (count === 0) return null;
  return (
    <span className="px-2 py-0.5 rounded-full text-xs bg-[var(--color-border)] text-[var(--color-text-muted)] tabular-nums">
      {count} {label}
    </span>
  );
}

/** `#12  ▽ → LT(2, 0x2c)` */
function BindingRow({
  keyIndex,
  from,
  to,
}: {
  keyIndex: number;
  from?: unknown;
  to?: unknown;
}) {
  const bindingLabel = useSharedBindingLabel();
  return (
    <div className="flex items-center gap-2 text-xs py-0.5">
      <span className="w-10 flex-shrink-0 text-[var(--color-text-muted)] tabular-nums">
        #{keyIndex}
      </span>
      <span className="text-[var(--color-text-muted)] line-through">
        {bindingLabel(from)}
      </span>
      <span className="text-[var(--color-text-muted)]">→</span>
      <span className="text-[var(--color-neon)]">{bindingLabel(to)}</span>
    </div>
  );
}

function LayerCard({
  layer,
  defaultExpanded,
}: {
  layer: LayerDiff;
  defaultExpanded: boolean;
}) {
  const { t } = useLanguage();
  const [showAll, setShowAll] = useState(false);
  const changeCount = layer.bindingChanges.length + (layer.nameChange ? 1 : 0);
  const visible = showAll
    ? layer.bindingChanges
    : layer.bindingChanges.slice(0, 50);

  return (
    <SectionCard
      defaultOpen={defaultExpanded}
      icon={
        <span className="text-xs text-[var(--color-text-muted)] tabular-nums">
          L{layer.layerIndex}
        </span>
      }
      title={
        layer.layerName || t("Layer {{index}}", { index: layer.layerIndex })
      }
      summary={
        <span className="text-xs text-[var(--color-text-muted)] tabular-nums">
          {t("{{count}} changes", { count: changeCount })}
        </span>
      }
    >
      {layer.nameChange && (
        <p className="text-sm text-[var(--color-text)] mb-3">
          {t("Rename")}:{" "}
          <span className="text-[var(--color-text-muted)] line-through">
            {layer.nameChange.from ?? "—"}
          </span>{" "}
          →{" "}
          <span className="text-[var(--color-neon)]">
            {layer.nameChange.to}
          </span>
        </p>
      )}

      {layer.bindingChanges.length > 0 && (
        <div className="mb-3">
          {visible.map((change) => (
            <BindingRow
              key={change.keyIndex}
              keyIndex={change.keyIndex}
              from={change.from}
              to={change.to}
            />
          ))}
          {!showAll && layer.bindingChanges.length > visible.length && (
            <button
              className="btn-ghost text-xs mt-2"
              onClick={() => setShowAll(true)}
            >
              {t("Show all {{count}} keys", {
                count: layer.bindingChanges.length,
              })}
            </button>
          )}
        </div>
      )}
    </SectionCard>
  );
}

function CollectionList({
  title,
  changes,
}: {
  title: string;
  changes: CollectionChange[];
}) {
  if (changes.length === 0) return null;
  return (
    <div className="glass-card p-6">
      <h4 className="text-sm font-medium text-[var(--color-text)] mb-2">
        {title}
      </h4>
      {changes.map((change) => (
        <details key={change.index} className="text-xs mb-1">
          <summary className="cursor-pointer text-[var(--color-text-muted)]">
            {change.label}
            {change.to === undefined ? " (removed)" : ""}
          </summary>
          <pre className="mt-1 p-2 rounded bg-[var(--color-border)] overflow-x-auto text-[10px] text-[var(--color-text-muted)]">
            {JSON.stringify(change.to ?? change.from, null, 2)}
          </pre>
        </details>
      ))}
    </div>
  );
}

export function KeymapDiffView({
  diff,
  defaultExpanded = false,
  markUnsupported = false,
  behaviorNames,
}: {
  diff: KeymapDiff;
  defaultExpanded?: boolean;
  markUnsupported?: boolean;
  behaviorNames?: string[];
}) {
  const { t } = useLanguage();
  const [showLargeDiff, setShowLargeDiff] = useState(false);
  const counts = countDiff(diff);
  const layers = groupByLayer({ ...diff, moduleChanges: [] });
  const moduleNames = [
    ...new Set(diff.moduleChanges.map((change) => change.moduleName)),
  ];
  const { writable, skipped } = splitWritableKeymapDiff(diff, behaviorNames);
  if (markUnsupported && !isEmptyDiff(skipped)) {
    return (
      <div className="space-y-4">
        {!isEmptyDiff(writable) && (
          <KeymapDiffView diff={writable} defaultExpanded={defaultExpanded} />
        )}
        <section
          className="rounded-lg border border-[var(--color-warning)] p-3 space-y-3"
          aria-label={t("Unsupported changes (will be skipped)")}
        >
          <h4 className="text-sm font-medium text-[var(--color-warning)]">
            {t("Unsupported changes (will be skipped)")}
          </h4>
          <KeymapDiffView diff={skipped} defaultExpanded={defaultExpanded} />
        </section>
      </div>
    );
  }
  // A full keymap replacement is several hundred rows; rendering them all is
  // slow and tells the user nothing they cannot get from the counts.
  const isLarge =
    counts.bindings > BINDING_ROW_LIMIT && !showLargeDiff && !defaultExpanded;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Chip label={t("bindings")} count={counts.bindings} />
        <Chip label={t("layer names")} count={counts.layerNames} />
        <Chip label={t("combos")} count={counts.combos} />
        <Chip label={t("macros")} count={counts.macros} />
        <Chip label={t("Tapdances")} count={counts.tapDances} />
        <Chip label={t("modules")} count={counts.modules} />
      </div>

      {isLarge ? (
        <div className="glass-card p-6">
          <p className="text-sm text-[var(--color-text-muted)] mb-3">
            {t(
              "This replaces most of the keymap ({{count}} keys). The full list is long.",
              { count: counts.bindings },
            )}
          </p>
          <button
            className="btn-ghost text-sm"
            onClick={() => setShowLargeDiff(true)}
          >
            {t("Show the full list anyway")}
          </button>
        </div>
      ) : (
        layers.map((layer) => (
          <LayerCard
            key={layer.layerIndex}
            layer={layer}
            defaultExpanded={defaultExpanded}
          />
        ))
      )}

      <CollectionList title={t("Combos")} changes={diff.comboChanges} />
      <CollectionList title={t("Macros")} changes={diff.macroChanges} />
      <CollectionList
        title={t("Tapdances")}
        changes={diff.tapDanceChanges ?? []}
      />

      {moduleNames.map((name) => (
        <SectionCard
          key={name}
          icon={<IconAdjustments size={16} />}
          title={`${t("Module")}: ${name}`}
          defaultOpen={defaultExpanded}
        >
          {diff.moduleChanges
            .filter((change) => change.moduleName === name)
            .map((change) => (
              <div key={`${change.scope}:${change.layerIndex ?? "global"}`}>
                <h4 className="text-xs text-[var(--color-text-muted)] mt-2">
                  {change.scope === "global"
                    ? t("Global settings")
                    : t("Layer {{index}}", { index: change.layerIndex ?? 0 })}
                </h4>
                <ModuleChangeDetails change={change} />
              </div>
            ))}
        </SectionCard>
      ))}
    </div>
  );
}
