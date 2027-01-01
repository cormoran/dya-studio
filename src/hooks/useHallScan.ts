import { useContext, useEffect, useMemo, useState } from "react";
import { pageBase } from "../lib/hallCalibration";
import { ZMKAppContext } from "@cormoran/zmk-studio-react-hook";
import { useCustomSubsystem } from "./useCustomSubsystem";
import {
  Request,
  Response,
  Snapshot,
  type Thresholds,
} from "../proto/cormoran/hall/hall";

export const HALL_IDENTIFIER = "cormoran__hall";
export class HallSettingError extends Error {}

export const codec = {
  encode: (request: Request) => Request.encode(request).finish(),
  decode: (payload: Uint8Array) => Response.decode(payload),
};
type Call = (request: Request) => Promise<Response | null>;

export async function invoke(call: Call, request: Request) {
  const response = await call(request);
  if (response?.error) {
    const errors: Record<number, string> = {
      [-16]: "Release the magnetic keys and try again.",
      [-17]: "An extra trigger already uses this threshold.",
      [-28]: "Storage full. Clear individual magnetic switch settings.",
    };
    throw new HallSettingError(
      errors[response.error.code] ??
        "Check the magnetic switch settings and try again.",
    );
  }
  if (!response) throw new Error();
  return response;
}

export async function readThresholds(
  call: Call,
  request: Pick<Request, "get" | "set" | "clear">,
) {
  const response = await invoke(call, request);
  const value = (
    request.get ? response.get : request.set ? response.set : response.clear
  )?.thresholds;
  if (
    !value ||
    value.primary < 3 ||
    value.primary > 100 ||
    value.globalPrimary < 3 ||
    value.globalPrimary > 100
  )
    throw new Error();
  return value;
}

// Keep 20 Hz samples out of the page render path. Only keys whose level
// changed need to update, and each half can expire independently.
export class HallLevels {
  private values = new Uint8Array(81);
  private contacts = new Uint8Array(81);
  private events = new EventTarget();
  subscribe = (listener: () => void) => {
    this.events.addEventListener("change", listener);
    return () => this.events.removeEventListener("change", listener);
  };
  get = (key: number) => this.values[key];
  sample = (key: number) => this.values[key] + 256 * this.contacts[key];
  update(first: number, levels: Uint8Array, contacts?: Uint8Array) {
    if ((first !== 1 && first !== 41) || levels.length > 40) return;
    let changed = false;
    for (let i = 0; i < 40; i++) {
      const value = levels[i] <= 100 ? levels[i] : 0;
      const bits =
        i < levels.length && contacts
          ? (contacts[i >> 2] >> (2 * (i % 4))) & 3
          : 0;
      if (
        this.values[first + i] !== value ||
        this.contacts[first + i] !== bits
      ) {
        this.contacts[first + i] = bits;
        this.values[first + i] = value;
        changed = true;
      }
    }
    if (changed) this.events.dispatchEvent(new Event("change"));
  }
}

export function hallPositions(
  page: Snapshot,
  layout: number,
  keyCount: number,
) {
  const { firstKey, sensors } = page;
  const positions = new Map<number, number>();
  if (!pageBase(page, layout)) return positions;
  // Each 12-byte diagnostic record carries the active layout position
  // at offset 6. Sensor IDs are one-based and need not follow key order.
  for (let i = 0; i < sensors.length; i += 12) {
    const position = sensors[i + 6];
    if (position !== 255 && position < keyCount)
      positions.set(position, firstKey + i / 12);
  }
  return positions;
}

export function useHallScan(
  active: boolean,
  layout: number,
  keyCount: number,
  stream: boolean,
) {
  const subscribe = useContext(ZMKAppContext)?.onNotification;
  const { subsystem, ready, call } = useCustomSubsystem(
    HALL_IDENTIFIER,
    codec,
    { unlockGate: false },
  );
  const index = subsystem?.index;
  const [attempt, retry] = useState(0);
  const session = useMemo(
    () =>
      active && ready && subscribe && index !== undefined
        ? {
            subscribe,
            index,
            call,
            layout,
            keyCount,
            attempt,
            levels: new HallLevels(),
          }
        : null,
    [active, ready, subscribe, index, call, layout, keyCount, attempt],
  );
  const [data, setData] = useState<{
    session: typeof session;
    global: Thresholds;
    keys: Map<number, { id: number; value: Thresholds }>;
  }>();
  const [error, setError] = useState(false);
  const [report, setReport] = useState({ floor: 0, intervalMs: 50 });
  useEffect(() => {
    if (!ready) setReport({ floor: 0, intervalMs: 50 });
  }, [ready]);
  const [streamError, setStreamError] = useState(false);
  const current = session && data?.session === session ? data : null;
  useEffect(() => {
    setError(false);
    setData(undefined);
    if (!session) return;
    let live = true;
    let watching = false;
    let timer: number | undefined;
    const queue = new Map<number, number>();
    const seen = new Set<number>();
    let reading = false;
    async function load() {
      if (reading) return;
      reading = true;
      // Serialize reads on the shared Studio transport, but publish in
      // small batches so an 80-key board need not render the page 80 times.
      const pending = new Map<number, { id: number; value: Thresholds }>();
      function publish() {
        if (!live || !pending.size) return;
        const batch = [...pending];
        pending.clear();
        setData((old) => {
          if (!old || old.session !== session) return old;
          const keys = new Map(old.keys);
          for (const [position, key] of batch) {
            const value = key.value;
            keys.set(
              position,
              value.primaryOverridden
                ? key
                : {
                    id: key.id,
                    value: {
                      ...value,
                      primary: old.global.primary,
                      globalPrimary: old.global.primary,
                    },
                  },
            );
          }
          return { ...old, keys };
        });
      }
      try {
        for (const [position, id] of queue) {
          queue.delete(position);
          const value = await readThresholds(call, { get: { key: id } });
          if (!live) return;
          pending.set(position, { id, value });
          if (pending.size >= 8) publish();
        }
      } catch {
        if (live) setError(true);
      } finally {
        publish();
        reading = false;
      }
    }
    const unsubscribe = session.subscribe({
      type: "custom",
      subsystemIndex: session.index,
      callback: ({ payload }) => {
        if (!watching) return;
        try {
          for (const [position, id] of hallPositions(
            Snapshot.decode(payload),
            layout,
            keyCount,
          )) {
            if (seen.has(position)) continue;
            seen.add(position);
            queue.set(position, id);
          }
          void load();
        } catch {
          setError(true);
        }
      },
    });
    async function watch(enabled: boolean) {
      const response = await invoke(call, {
        diagnostics: { enabled, positionsOnly: true },
      });
      if (!response.diagnostics) throw new Error();
    }
    function stop() {
      if (!watching) return;
      watching = false;
      void watch(false).catch(() => {
        if (live) setError(true);
      });
    }
    async function start() {
      const global = await readThresholds(call, { get: { key: 0 } });
      if (!live) return;
      setData({ session, global, keys: new Map() });
      watching = true;
      await watch(true);
      if (live)
        timer = window.setTimeout(() => {
          stop();
          if (!seen.size) setError(true);
        }, 2500);
    }
    void start().catch(() => {
      if (live) setError(true);
    });
    return () => {
      live = false;
      unsubscribe();
      window.clearTimeout(timer);
      stop();
    };
  }, [session, call, layout, keyCount]);

  useEffect(() => {
    setStreamError(false);
    if (!session || !stream) return;
    let live = true;
    const timers = new Map<number, number>();
    const unsubscribe = session.subscribe({
      type: "custom",
      subsystemIndex: session.index,
      callback: ({ payload }) => {
        try {
          const { firstKey, levels, sensors, contacts } =
            Snapshot.decode(payload);
          if (
            sensors.length ||
            (firstKey !== 1 && firstKey !== 41) ||
            levels.length > 40
          )
            return;
          session.levels.update(firstKey, levels, contacts);
          window.clearTimeout(timers.get(firstKey));
          timers.set(
            firstKey,
            window.setTimeout(
              () => session.levels.update(firstKey, new Uint8Array()),
              1000,
            ),
          );
        } catch {
          setStreamError(true);
        }
      },
    });
    let timer: number | undefined;
    async function renew() {
      try {
        const { stream } = await invoke(call, {
          stream: { enabled: true, ...report },
        });
        if (
          !stream?.enabled ||
          stream.floor !== report.floor ||
          stream.intervalMs !== report.intervalMs
        )
          throw new Error();
        if (live) timer = window.setTimeout(renew, 4000);
      } catch {
        if (live) setStreamError(true);
      }
    }
    void renew();
    return () => {
      live = false;
      unsubscribe();
      window.clearTimeout(timer);
      timers.forEach((id) => window.clearTimeout(id));
      for (const first of [1, 41])
        session.levels.update(first, new Uint8Array());
      void call({ stream: { enabled: false, floor: 0, intervalMs: 50 } }).catch(
        () => {},
      );
    };
  }, [session, stream, call, report]);

  async function apply(
    id: number,
    primary: number,
    extra: Thresholds["extra"],
    polarity: Thresholds["polarity"] = 0,
  ) {
    const value = await readThresholds(
      call,
      id && !primary && !extra && !polarity
        ? { clear: { key: id } }
        : { set: { key: id, primary, extra, polarity } },
    );
    setData((old) => {
      if (!old || old.session !== session) return old;
      const keys = new Map(old.keys);
      for (const [position, key] of keys) {
        if (key.id === id) keys.set(position, { id, value });
        else if (!id)
          keys.set(position, {
            ...key,
            value: {
              ...key.value,
              globalPrimary: value.primary,
              globalPolarity: value.globalPolarity,
              primary: key.value.primaryOverridden
                ? key.value.primary
                : value.primary,
            },
          });
      }
      return { ...old, global: id ? old.global : value, keys };
    });
  }
  return {
    report,
    setReport,
    call,
    available: ready,
    session,
    current,
    apply,
    error: session && (error || streamError),
    retry: () => retry((n) => n + 1),
  };
}
