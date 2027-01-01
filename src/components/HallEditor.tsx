import { useState, type ComponentProps } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { HallTuning } from "./HallTuning";
import { KeycodeSelector } from "./KeycodeSelector";
import { useConnection } from "../hooks/useConnection";
import { useLanguage } from "../hooks/useLanguage";
import type { Thresholds } from "../proto/cormoran/hall/hall";
import { HallSettingError, type useHallScan } from "../hooks/useHallScan";
import { formatBehaviorBinding } from "../lib/behaviorMetadata";

type Props = Pick<
  ComponentProps<typeof KeycodeSelector>,
  "behaviors" | "layers" | "keyboardLayout" | "runtimeMacros"
> & {
  id: number;
  initial: Thresholds;
  label: string;
  controls?: ReturnType<typeof useHallScan>;
  apply: ReturnType<typeof useHallScan>["apply"];
  close: () => void;
};

export function HallEditor({
  id,
  initial,
  label,
  apply,
  controls,
  close,
  ...selector
}: Props) {
  const { t } = useLanguage();
  const { connectionMethod } = useConnection();
  const [custom, setCustom] = useState(!id || initial.primaryOverridden);
  const [polarity, setPolarity] = useState(initial.polarity);
  const [primary, setPrimary] = useState(initial.primary);
  const [extra, setExtra] = useState(initial.extra);
  const [selecting, setSelecting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const effective = custom ? primary : initial.globalPrimary;
  const conflict = extra?.threshold === effective;
  const extraName =
    extra &&
    (selector.behaviors.has(extra.behaviorId)
      ? formatBehaviorBinding(
          extra,
          selector.behaviors.get(extra.behaviorId)!,
          selector,
        )
      : "#" + extra.behaviorId);
  async function save() {
    setBusy(true);
    try {
      await apply(id, custom ? primary : 0, extra, polarity);
      close();
    } catch (e) {
      setError(
        (e instanceof HallSettingError && e.message) ||
          "Could not apply magnetic switch settings.",
      );
      setBusy(false);
    }
  }
  function slider(
    name: string,
    value: number,
    change: (n: number) => void,
    disabled = false,
  ) {
    return (
      <label className="block space-y-2">
        <span className="flex justify-between">
          {name}
          <strong className="text-[var(--color-electric)]">{value}%</strong>
        </span>
        <input
          className="w-full accent-[var(--color-electric)] disabled:opacity-40"
          type="range"
          aria-label={name}
          min={3}
          max={100}
          value={value}
          disabled={disabled}
          onChange={(e) => change(e.target.valueAsNumber)}
        />
      </label>
    );
  }
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/50 z-[9998]" />
        <Dialog.Content className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[92vw] max-w-sm bg-[var(--color-surface)] text-[var(--color-text)] rounded-xl border border-[var(--color-border)] shadow-2xl z-[9999] p-5 max-h-[90dvh] overflow-y-auto text-sm space-y-4">
          <Dialog.Title className="text-base font-semibold break-words">
            {t("Magnetic switches")} · {label}
          </Dialog.Title>
          <Dialog.Description className="text-xs text-[var(--color-text-secondary)]">
            {id ? t("Switch settings apply across layers.") : ""}{" "}
            {t(
              connectionMethod === "demo"
                ? "Changes reset when you reconnect to Demo."
                : initial.persistent
                  ? "Apply saves immediately on the keyboard."
                  : "Changes last until the keyboard restarts.",
            )}
          </Dialog.Description>
          <fieldset disabled={busy} className="space-y-4">
            {!!id && (
              <label className="flex gap-2 items-center">
                <input
                  type="checkbox"
                  checked={!custom}
                  onChange={(e) => setCustom(!e.target.checked)}
                />
                {t("Use global threshold")}
              </label>
            )}
            <label className="flex justify-between items-center">
              {t("Sensor polarity")}
              <select
                className="bg-[var(--color-surface)] p-1 rounded border border-[var(--color-border)]"
                value={polarity}
                onChange={(e) =>
                  setPolarity(Number(e.target.value) as Thresholds["polarity"])
                }
              >
                <option value={0}>
                  {t(id ? "Use global polarity" : "Automatic")}
                </option>
                <option value={1}>{t("Increasing")}</option>
                <option value={2}>{t("Decreasing")}</option>
                {!!id && <option value={3}>{t("Automatic")}</option>}
              </select>
            </label>
            {slider(
              t(id ? "Primary threshold" : "Global threshold"),
              effective,
              setPrimary,
              !custom,
            )}
            {!!id && (
              <div className="border-t border-[var(--color-border)] pt-3 space-y-3">
                <button
                  type="button"
                  className="w-full border border-[var(--color-border)] rounded-lg p-2 hover:border-[var(--color-electric)] break-words"
                  onClick={() => setSelecting(true)}
                >
                  {t("Extra behavior")} · {extraName || t("Select behavior")}
                </button>
                {extra && (
                  <>
                    {slider(
                      t("Extra threshold"),
                      extra.threshold,
                      (threshold) => setExtra({ ...extra, threshold }),
                    )}
                    <label className="flex gap-2 items-center">
                      <input
                        type="checkbox"
                        checked={!!extra.exclusiveMs}
                        onChange={(e) =>
                          setExtra({
                            ...extra,
                            exclusiveMs: e.target.checked ? 100 : 0,
                          })
                        }
                      />
                      {t("Only one action per press")}
                    </label>
                    {!!extra.exclusiveMs && (
                      <label className="block text-xs">
                        {t("Deep press window")} · {extra.exclusiveMs} ms
                        <input
                          className="w-full"
                          type="range"
                          min={1}
                          max={250}
                          value={extra.exclusiveMs}
                          onChange={(e) =>
                            setExtra({
                              ...extra,
                              exclusiveMs: e.target.valueAsNumber,
                            })
                          }
                        />
                      </label>
                    )}
                    <button
                      type="button"
                      className="text-xs underline"
                      onClick={() => setExtra(undefined)}
                    >
                      {t("Remove extra behavior")}
                    </button>
                  </>
                )}
              </div>
            )}
            {controls && (
              <HallTuning id={id} controls={controls} setBusy={setBusy} />
            )}
            {(conflict || error) && (
              <p role="alert" className="text-red-400">
                {t(conflict ? "Choose two different thresholds." : error)}
              </p>
            )}
            <div className="flex justify-end gap-3">
              <button type="button" onClick={close}>
                {t("Cancel")}
              </button>
              <button
                type="button"
                className="rounded-lg bg-[var(--color-electric)] text-[var(--color-bg)] px-4 py-2 disabled:opacity-50"
                disabled={conflict}
                onClick={() => void save()}
              >
                {t("Apply")}
              </button>
            </div>
          </fieldset>
          {selecting && (
            <KeycodeSelector
              {...selector}
              open
              modalLayer="nested"
              targetLabel={label + " · " + t("Extra behavior")}
              currentBinding={extra}
              onClose={() => setSelecting(false)}
              onSelect={(binding) => {
                setExtra({
                  ...binding,
                  exclusiveMs: extra?.exclusiveMs ?? 0,
                  threshold: extra?.threshold ?? (effective === 75 ? 20 : 75),
                });
                setSelecting(false);
              }}
            />
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
