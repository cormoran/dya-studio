import { useState } from "react";
import { invoke, type useHallScan } from "../hooks/useHallScan";
import { useLanguage } from "../hooks/useLanguage";
import { Tuning } from "../proto/cormoran/hall/hall";

type Props = {
  id: number;
  controls: ReturnType<typeof useHallScan>;
  setBusy: (busy: boolean) => void;
};
export function HallTuning({ id, controls, setBusy }: Props) {
  const { t } = useLanguage();
  const [draft, set] = useState<Tuning>();
  const [saved, setSaved] = useState<Tuning>();
  const [override, custom] = useState(false);
  const [message, status] = useState("");
  const [report, change] = useState(controls.report);
  async function request(save: boolean) {
    setBusy(true);
    status("");
    try {
      // Changing stream options alone should not write to flash.
      if (save && !id && draft === saved) {
        controls.setReport(report);
        status("Tuning applied.");
        return;
      }
      const tuning = id
        ? override && draft
          ? Tuning.create({ press: draft.press, release: draft.release })
          : undefined
        : draft;
      const reply = await invoke(
        controls.call,
        save ? { setTuning: { key: id, tuning } } : { getTuning: { key: id } },
      );
      const data = save ? reply.setTuning : reply.getTuning;
      if (!data?.tuning) throw new Error();
      set(data.tuning);
      setSaved(data.tuning);
      custom(data.overridden);
      if (save) {
        if (!id) controls.setReport(report);
        status("Tuning applied.");
      }
    } catch {
      status("Could not read or apply tuning. Retry.");
    } finally {
      setBusy(false);
    }
  }
  function edit(p: Partial<Tuning>) {
    if (draft) set({ ...draft, ...p });
    status("");
  }
  const toggle = (
    name: string,
    on: boolean,
    update: (value: boolean) => void,
  ) => (
    <label className="flex gap-2 items-center">
      <input
        type="checkbox"
        checked={on}
        onChange={(e) => update(e.target.checked)}
      />
      {t(name)}
    </label>
  );
  function range(name: string, key: keyof Tuning, min: number, max: number) {
    if (!draft) return;
    return (
      <label className="block text-xs">
        {t(name)} · {draft[key]}%
        <input
          className="block w-full"
          type="range"
          min={min}
          max={max}
          value={draft[key]}
          onChange={(e) => edit({ [key]: e.target.valueAsNumber })}
        />
      </label>
    );
  }
  const invalid =
    draft &&
    !id &&
    (!(draft.curve25 < draft.curve50 && draft.curve50 < draft.curve75) ||
      !Number.isInteger(draft.strokeUm) ||
      (draft.strokeUm !== 0 &&
        (draft.strokeUm < 1000 || draft.strokeUm > 10000)));
  return (
    <details
      className="border-y border-[var(--color-border)] py-2 space-y-3"
      onToggle={(e) => {
        if (e.currentTarget.open && !draft) void request(false);
      }}
    >
      <summary className="cursor-pointer font-medium">
        {t(id ? "Rapid Trigger" : "Signal tuning & Rapid Trigger")}
      </summary>
      {draft && (
        <>
          {!id && (
            <>
              <label className="flex justify-between">
                {t("ADC filter")}
                <select
                  className="bg-[var(--color-surface)]"
                  value={draft.filter}
                  onChange={(e) => edit({ filter: +e.target.value })}
                >
                  {[
                    "Off",
                    "Median",
                    "Median + light EMA",
                    "Median + strong EMA",
                  ].map((s, i) => (
                    <option key={s} value={i}>
                      {t(s)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex gap-2 justify-between">
                {t("Stroke (µm, 0 = board default)")}
                <input
                  className="w-20 bg-transparent border rounded"
                  type="number"
                  min={0}
                  max={10000}
                  value={Number.isNaN(draft.strokeUm) ? "" : draft.strokeUm}
                  onChange={(e) => edit({ strokeUm: e.target.valueAsNumber })}
                />
              </label>
              <div className="grid grid-cols-2 gap-3">
                {range("Top dead zone", "top", 0, 30)}
                {range("Bottom dead zone", "bottom", 0, 30)}
              </div>
              {range("Hysteresis", "hysteresis", 1, 10)}
              <div>
                {t("Travel curve")}
                <div className="grid grid-cols-3 gap-2">
                  {range("25%", "curve25", 1, 99)}
                  {range("50%", "curve50", 1, 99)}
                  {range("75%", "curve75", 1, 99)}
                </div>
              </div>
              {invalid && (
                <p role="alert">
                  {t(
                    "Use increasing curve values and a stroke of 0 or 1000–10000 µm.",
                  )}
                </p>
              )}
            </>
          )}
          {!!id &&
            toggle("Use global Rapid Trigger", !override, (v) => {
              custom(!v);
              status("");
            })}
          <fieldset
            className="space-y-2 disabled:opacity-60"
            disabled={!!id && !override}
          >
            {toggle("Rapid Trigger", !!draft.press, (v) =>
              edit({ press: v ? 3 : 0, release: v ? 3 : 0 }),
            )}
            {!!draft.press && (
              <div className="grid grid-cols-2 gap-3">
                {range("Re-press", "press", 1, 15)}
                {range("Release distance", "release", 1, 15)}
              </div>
            )}
          </fieldset>
          {!id && (
            <div className="space-y-2 text-xs">
              <strong>{t("Stream settings (this session)")}</strong>
              <label className="block">
                {t("Reporting floor")} · {report.floor}%
                <input
                  className="w-full"
                  type="range"
                  min={0}
                  max={100}
                  value={report.floor}
                  onChange={(e) => {
                    change({ ...report, floor: e.target.valueAsNumber });
                    status("");
                  }}
                />
              </label>
              <label className="block">
                {t("Report interval")} · {report.intervalMs} ms
                <input
                  className="w-full"
                  type="range"
                  min={25}
                  max={250}
                  value={report.intervalMs}
                  onChange={(e) => {
                    change({ ...report, intervalMs: e.target.valueAsNumber });
                    status("");
                  }}
                />
              </label>
            </div>
          )}
        </>
      )}
      <button
        type="button"
        className="w-full rounded-lg border border-[var(--color-electric)] py-2 disabled:opacity-50"
        disabled={invalid}
        onClick={() => void request(!!draft)}
      >
        {t(draft ? "Apply tuning now" : "Retry")}
      </button>
      {message && <p role="status">{t(message)}</p>}
    </details>
  );
}
