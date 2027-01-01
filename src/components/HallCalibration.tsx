import { useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { useLanguage } from "../hooks/useLanguage";
import { useConnection } from "../hooks/useConnection";
import { useHallCalibration } from "../hooks/useHallCalibration";
import {
  releaseError,
  measured,
  storedBytes,
  backupJSON,
  parseBackup,
  type Half,
  calibrationPair,
  midpoint,
  type Sensor,
} from "../lib/hallCalibration";

const button =
  "rounded-lg border border-[var(--color-border)] px-3 py-2 hover:border-[var(--color-electric)] disabled:opacity-40";
const primary =
  "rounded-lg bg-[var(--color-electric)] text-[var(--color-bg)] px-3 py-2 disabled:opacity-40";
const row = "flex flex-wrap items-center gap-2";
export function HallCalibration({
  layout,
  binding,
  close,
}: {
  layout: number;
  binding: (position: number) => string;
  close: () => void;
}) {
  const { t } = useLanguage();
  const demo = useConnection().connectionMethod === "demo";
  const { halves, now, busy, run, message, failed, clear, history } =
    useHallCalibration(layout);
  const [selection, select] = useState<number>();
  const fresh = (s?: { time: number }) => s && now - s.time < 1800;
  const sides = Object.values(halves).filter((s) => !!s);
  const active = sides.find((s) => fresh(s) && s.phase >= 2);
  const side =
    active ??
    sides.find(
      (s) =>
        selection &&
        selection >= s.firstKey &&
        selection < s.firstKey + s.count,
    ) ??
    sides[0];
  const first = side?.firstKey ?? 1;
  const id =
    active?.target ||
    (side && selection && selection >= first && selection < first + side.count
      ? selection
      : first);
  const key = side?.keys.get(id);
  const ids = Array.from({ length: side?.count ?? 0 }, (_, i) => first + i);
  const done = (id: number) => {
    const sensor = side?.keys.get(id);
    return fresh(sensor) && sensor && measured(sensor);
  };
  const required = side?.target ? [side.target] : ids;
  const progress = required.filter(done).length;
  const measuring = side?.phase === 3;
  const current = fresh(side);
  const error = side && releaseError(side);
  const partial =
    side &&
    measuring &&
    !side.target &&
    progress > 0 &&
    progress < side.count &&
    ids.every(
      (n) => fresh(side.keys.get(n)) && side.keys.get(n)?.status !== undefined,
    );
  function write(key: number, endpoints: Uint8Array, redo = false) {
    if (
      !side ||
      side.phase !== 0 ||
      !storedBytes(side, key, endpoints.length / 2, now)
    )
      return;
    void run(
      first,
      "setCalibration",
      {
        key,
        layout,
        count: side.count,
        endpoints,
        token: crypto.getRandomValues(new Uint32Array(1))[0] || 1,
      },
      redo,
    );
  }
  function start(key: number) {
    void run(first, "startCalibration", { firstKey: first, key, layout });
  }
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open && !busy && !active) close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/50 z-[9998]" />
        <Dialog.Content className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[94vw] max-w-xl bg-[var(--color-surface)] text-[var(--color-text)] rounded-xl border border-[var(--color-border)] shadow-2xl z-[9999] p-4 max-h-[92dvh] overflow-y-auto text-sm space-y-3">
          <div className="flex justify-between items-center">
            <Dialog.Title className="text-base font-semibold">
              {t("Magnetic switch calibration")}
            </Dialog.Title>
            <Dialog.Close
              className="underline disabled:opacity-40"
              disabled={!!active || busy}
            >
              {t("Close")}
            </Dialog.Close>
          </div>
          <Dialog.Description className="text-xs text-[var(--color-text-secondary)]">
            {t(
              "Magnetic input is paused. Close this panel and release all keys to resume.",
            )}{" "}
            {demo &&
              t(
                "Demo presses keys automatically. Reconnecting resets changes.",
              )}
          </Dialog.Description>
          {failed && (
            <p role="alert">{t("Sensor connection failed. Retrying…")}</p>
          )}
          {busy ? (
            <p role="status">{t("Waiting for confirmation…")}</p>
          ) : (
            message && <p role="status">{t(message)}</p>
          )}
          <fieldset disabled={busy} className="space-y-3">
            {sides.length > 1 && (
              <div className={row}>
                {sides.map((s) => (
                  <button
                    key={s.firstKey}
                    disabled={!!active}
                    className={first === s.firstKey ? primary : button}
                    onClick={() => {
                      select(s.firstKey);
                      clear();
                    }}
                  >
                    {s.firstKey === 1
                      ? t("Central")
                      : t("Peripheral {{n}}", { n: 1 })}
                  </button>
                ))}
              </div>
            )}
            {!side || !current ? (
              <p>{t("Waiting for sensor data…")}</p>
            ) : (
              <>
                {!!side.result && (
                  <p role="alert">
                    {error
                      ? t(error, { id: side.target })
                      : t(
                          "Calibration failed. Check the sensors and try again.",
                        )}{" "}
                    ({side.result})
                  </p>
                )}
                {!!side.pendingKey && !active && (
                  <p>
                    {t("Key {{id}} needs calibration or a stable release.", {
                      id: side.pendingKey,
                    })}
                  </p>
                )}
                {active ? (
                  <>
                    <div className={row}>
                      <strong className="mr-auto">
                        {measuring
                          ? t("Bottom out each key")
                          : t("Measuring release. Keep all keys up.")}{" "}
                        {measuring ? progress : 0} / {required.length}
                      </strong>
                      <button
                        className={button}
                        onClick={() =>
                          void run(first, "cancelCalibration", {
                            firstKey: first,
                          })
                        }
                      >
                        {t("Cancel")}
                      </button>
                      <button
                        className={primary}
                        disabled={!measuring || progress !== required.length}
                        onClick={() =>
                          void run(first, "saveCalibration", {
                            firstKey: first,
                            partial: false,
                          })
                        }
                      >
                        {t("Save")}
                      </button>
                      {partial && (
                        <button
                          className={button}
                          onClick={() => {
                            if (
                              window.confirm(
                                t(
                                  "Save measured keys only? Other keys keep their saved values. Uncalibrated keys may keep input paused.",
                                ),
                              )
                            )
                              void run(first, "saveCalibration", {
                                firstKey: first,
                                partial: true,
                              });
                          }}
                        >
                          {t("Save measured keys only")}
                        </button>
                      )}
                    </div>
                    <p className="text-xs">
                      {t("Save within three minutes or cancel to discard.")}
                    </p>
                  </>
                ) : side.phase === 1 ? (
                  <p>{t("Measuring release. Keep all keys up.")}</p>
                ) : (
                  <>
                    <p>
                      {t("Release all keys before starting.")}{" "}
                      {side.saved && t("All keys calibrated.")}
                    </p>
                    <div className={row}>
                      <button className={primary} onClick={() => start(0)}>
                        {t("Calibrate this half")}
                      </button>
                      <button
                        className={button}
                        disabled={!fresh(key)}
                        onClick={() => start(id)}
                      >
                        {t("Calibrate key {{id}}", { id })}
                      </button>
                    </div>
                  </>
                )}
                {side.phase === 0 && !busy && (
                  <Backup
                    key={first + "-" + side.count + "-" + side.token}
                    side={side}
                    now={now}
                    write={write}
                    change={history[first]}
                  />
                )}
                <div className="grid grid-cols-8 sm:grid-cols-10 gap-1">
                  {ids.map((n) => {
                    const sensor = side.keys.get(n);
                    const ready = fresh(sensor);
                    const issue =
                      sensor?.fault ||
                      (error && n === side.target) ||
                      ((sensor?.status ?? 0) > 1 &&
                        !(measuring && sensor?.status === 6 && !sensor.down));
                    const complete = measuring
                      ? (!side.target || side.target === n) && done(n)
                      : sensor?.stored;
                    return (
                      <button
                        key={n}
                        className={`min-w-0 text-xs py-1 rounded border ${n === id ? "border-[var(--color-electric)] ring-1 ring-[var(--color-electric)]" : "border-[var(--color-border)]"} ${!ready ? "opacity-40" : issue ? "bg-red-500/30" : complete ? "bg-emerald-500/25" : ""}`}
                        aria-pressed={n === id}
                        disabled={!!active?.target}
                        onClick={() => {
                          select(n);
                          clear();
                        }}
                      >
                        {n}
                        {ready && (issue ? " !" : complete ? " ✓" : "")}
                        <span className="block truncate">
                          {ready && sensor && sensor.position !== 255
                            ? binding(sensor.position)
                            : "—"}
                        </span>
                      </button>
                    );
                  })}
                </div>
                {!key || !fresh(key) ? (
                  <p>{t("Waiting for sensor data…")}</p>
                ) : (
                  <>
                    <div className="rounded-lg bg-[var(--color-surface-elevated)] p-3 space-y-1 tabular-nums">
                      <div className={row}>
                        <strong className="mr-auto">
                          #{id} {key.position !== 255 && binding(key.position)}
                        </strong>{" "}
                        ADC {key.raw} ·{" "}
                        {key.level <= 100 ? key.level + "%" : "—"}
                      </div>
                      <div className="h-1 rounded bg-[var(--color-border)]">
                        <div
                          className="h-full rounded bg-[var(--color-electric)]"
                          style={{
                            width: (key.level <= 100 ? key.level : 0) + "%",
                          }}
                        />
                      </div>
                      <div className="grid grid-cols-3 text-center text-xs">
                        <span />
                        <span>{t("Released")}</span>
                        <span>{t("Bottom")}</span>
                        <span>
                          {t(measuring ? "Measured" : "Active values")}
                        </span>
                        <span>{key.up}</span>
                        <span>{key.down || "—"}</span>
                        <span>{t("Stored values")}</span>
                        <span>{key.stored?.[0] ?? "—"}</span>
                        <span>{key.stored?.[1] ?? "—"}</span>
                      </div>
                      <div className="flex flex-wrap gap-2 text-xs">
                        {key.filtered !== undefined && (
                          <span>
                            {t("Filtered ADC")} {key.filtered}
                          </span>
                        )}
                        {key.noise !== undefined && (
                          <span>
                            {t("Release spread")} {key.noise}
                          </span>
                        )}
                        {key.status !== undefined && (
                          <strong>
                            {t(
                              [
                                "Not measured",
                                "Stable",
                                "Unstable release",
                                "ADC clipped",
                                "Outside range",
                                "Missing samples",
                                "Insufficient travel",
                              ][key.status] ?? "Unknown",
                            )}
                          </strong>
                        )}
                      </div>
                      {key.fault && (
                        <p role="alert">
                          {t(
                            "Sensor fault. Check the switch and restart calibration.",
                          )}
                        </p>
                      )}
                    </div>
                    {side.phase === 0 && (
                      <Manual
                        key={id + "-" + side.token}
                        sensor={key}
                        minSpan={side.minSpan}
                        write={(endpoints) => write(id, endpoints)}
                      />
                    )}
                  </>
                )}
              </>
            )}
          </fieldset>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
function Manual({
  sensor,
  minSpan,
  write,
}: {
  sensor: Sensor;
  minSpan: number;
  write: (pair: Uint8Array) => void;
}) {
  const { t } = useLanguage();
  const [values, set] = useState(() =>
    (sensor.stored ?? [sensor.up, sensor.down]).map(String),
  );
  const pair = calibrationPair(Number(values[0]), Number(values[1]), minSpan);
  return (
    <div className="space-y-2">
      <strong>{t("Manual calibration")}</strong>
      <div className="grid grid-cols-2 gap-3">
        {["Released", "Bottom"].map((label, i) => {
          function change(value: string) {
            set(values.map((v, j) => (i === j ? value : v)));
          }
          return (
            <div key={label} className="min-w-0">
              <label className="text-xs">
                {t(label)}
                <input
                  type="number"
                  min={1}
                  max={4094}
                  className="block w-full p-2 rounded-lg border border-[var(--color-border)] bg-transparent text-base"
                  value={values[i]}
                  onChange={(e) => change(e.target.value)}
                />
              </label>
              <button
                className="text-xs underline py-2"
                onClick={() => change(String(sensor.raw))}
              >
                {t("Copy live ADC")}
              </button>
            </div>
          );
        })}
      </div>
      <p className="text-xs">
        {pair
          ? t("Rounded values: {{up}} → {{down}}", {
              up: midpoint(pair[0]),
              down: midpoint(pair[1]),
            })
          : t("Use integers 1–4094 at least {{span}} apart after rounding.", {
              span: minSpan,
            })}
      </p>
      <div className={row}>
        <button
          className={button}
          disabled={!sensor.stored}
          onClick={() => {
            if (
              window.confirm(
                t(
                  "Clear this saved pair? This half may stop responding until recalibrated.",
                ),
              )
            )
              write(Uint8Array.of(0, 0));
          }}
        >
          {t("Reset key")}
        </button>
        <button
          className={primary}
          disabled={!pair}
          onClick={() => pair && write(pair)}
        >
          {t("Save key")}
        </button>
      </div>
    </div>
  );
}

function Backup({
  side,
  now,
  write,
  change,
}: {
  side: Half;
  now: number;
  write: (key: number, bytes: Uint8Array, redo?: boolean) => void;
  change?: import("../lib/hallCalibration").CalibrationChange;
}) {
  const { t } = useLanguage();
  const [pending, set] = useState<Uint8Array>();
  const [invalid, error] = useState(false);
  const json = backupJSON(side, now);
  const match =
    change &&
    side.token === change.token &&
    !side.result &&
    side.count === change.count &&
    storedBytes(side, change.key, change.after.length / 2, now)?.every(
      (b, i) => b === change.after[i],
    );
  return (
    <div className="space-y-2 text-xs">
      {match && (
        <button
          className={button}
          onClick={() => write(change.key, change.before, !change.redo)}
        >
          {t(change.redo ? "Redo calibration" : "Undo calibration")}
        </button>
      )}
      <details>
        <summary className="cursor-pointer">
          {t("Calibration backup (this half)")}
        </summary>
        <div className="space-y-2 py-2">
          {json ? (
            <a
              className="underline"
              href={
                "data:application/json;charset=utf-8," +
                encodeURIComponent(json)
              }
              download={"hall-" + side.layout + "-" + side.firstKey + ".json"}
            >
              {t("Export JSON")}
            </a>
          ) : (
            t("Waiting for sensor data…")
          )}
          <input
            type="file"
            aria-label={t("Restore JSON")}
            accept=".json"
            className="block w-full"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              set(undefined);
              error(false);
              if (file)
                try {
                  set(parseBackup(await file.text(), side));
                } catch {
                  error(true);
                }
            }}
          />
          {invalid && (
            <p role="alert">
              {t(
                "Invalid calibration file or different half, layout or key count.",
              )}
            </p>
          )}
          {pending && (
            <>
              <p>
                {t(
                  "Use the same keyboard. Restore replaces this half and clears keys marked null.",
                )}
              </p>
              <button
                className={button}
                disabled={!json}
                onClick={() => {
                  write(side.firstKey, pending);
                  set(undefined);
                }}
              >
                {t("Restore JSON")}
              </button>
              <button className={button} onClick={() => set(undefined)}>
                {t("Cancel")}
              </button>
            </>
          )}
        </div>
      </details>
    </div>
  );
}
