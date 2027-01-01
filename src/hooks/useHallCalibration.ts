import { useEffect, useContext, useRef, useState } from "react";
import { ZMKAppContext } from "@cormoran/zmk-studio-react-hook";
import { Request, Snapshot } from "../proto/cormoran/hall/hall";
import {
  mergeDiagnostics,
  storedBytes,
  type CalibrationChange,
  type Halves,
} from "../lib/hallCalibration";
import { useCustomSubsystem } from "./useCustomSubsystem";
import { codec, HALL_IDENTIFIER, invoke } from "./useHallScan";

type Command = Required<
  Pick<
    Request,
    | "startCalibration"
    | "cancelCalibration"
    | "saveCalibration"
    | "setCalibration"
  >
>;
type Pending = {
  first: number;
  operation: keyof Command;
  token?: number;
  until: number;
  change?: Pick<CalibrationChange, "before" | "key" | "count" | "redo">;
};
export function useHallCalibration(layout: number) {
  const subscribe = useContext(ZMKAppContext)?.onNotification;
  const { subsystem, call } = useCustomSubsystem(HALL_IDENTIFIER, codec, {
    unlockGate: false,
  });
  const index = subsystem?.index;
  const [halves, setHalves] = useState<Halves>({});
  const [now, setNow] = useState(Date.now);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  const [history, remember] = useState<Record<number, CalibrationChange>>({});
  const pending = useRef<Pending | null>(null);
  function finish(message: string) {
    pending.current = null;
    setMessage(message);
    setBusy(false);
  }
  useEffect(() => {
    if (index === undefined || !subscribe) return;
    let live = true;
    let timer: number;
    const unsubscribe = subscribe({
      type: "custom",
      subsystemIndex: index,
      callback: ({ payload }) => {
        try {
          const page = Snapshot.decode(payload);
          const time = Date.now();
          setHalves((old) => mergeDiagnostics(old, page, layout, time));
        } catch {
          setFailed(true);
        }
      },
    });
    async function renew() {
      try {
        const response = await invoke(call, {
          diagnostics: { enabled: true, positionsOnly: false },
        });
        if (!response.diagnostics) throw new Error();
        if (live) setFailed(false);
      } catch {
        if (live) setFailed(true);
      }
      if (live) timer = window.setTimeout(renew, 4000);
    }
    void renew();
    const clock = window.setInterval(() => setNow(Date.now()), 250);
    return () => {
      live = false;
      unsubscribe();
      pending.current = null;
      window.clearTimeout(timer);
      window.clearInterval(clock);
      void call({
        diagnostics: { enabled: false, positionsOnly: false },
      }).catch(() => {});
    };
  }, [layout, call, index, subscribe]);
  // A split RPC can acknowledge forwarding before the peripheral commits.
  useEffect(() => {
    const task = pending.current;
    if (!task) return;
    const side = halves[task.first];
    if (now >= task.until) {
      finish("No confirmation. Check the stored values before retrying.");
      return;
    }
    if (!side || now - side.time >= 1800) return;
    if (task.operation === "setCalibration") {
      if (side.token !== task.token) return;
    } else if (task.operation === "startCalibration") {
      if (side.phase < 2) return;
    } else if (side.phase !== 0) return;
    if (task.change && !side.result) {
      const change = task.change;
      const after = storedBytes(
        side,
        change.key,
        change.before.length / 2,
        now,
      );
      if (!after) return;
      remember((old) => ({
        ...old,
        [task.first]: { ...change, after, token: side.token },
      }));
    }
    finish(
      side.result
        ? "Calibration failed. Check the sensors and try again."
        : task.operation === "saveCalibration" ||
            task.operation === "setCalibration"
          ? "Calibration updated."
          : "",
    );
  }, [halves, now]);
  async function run<K extends keyof Command>(
    first: number,
    operation: K,
    value: Command[K],
    redo = false,
  ) {
    if (pending.current) return;
    const side = halves[first];
    const key = "key" in value ? value.key : side?.target || first;
    const length =
      "endpoints" in value
        ? value.endpoints.length / 2
        : side?.target
          ? 1
          : side?.count;
    const before =
      side &&
      length &&
      (operation === "saveCalibration" || operation === "setCalibration")
        ? storedBytes(side, key, length, Date.now())
        : undefined;
    const task: Pending = {
      change:
        side && before ? { key, count: side.count, before, redo } : undefined,
      first,
      operation,
      token: "token" in value ? value.token : undefined,
      until: Date.now() + 6000,
    };
    pending.current = task;
    setBusy(true);
    setMessage("");
    try {
      const response = await invoke(call, { [operation]: value });
      if (!response[operation]) throw new Error();
    } catch {
      if (pending.current === task)
        finish("Calibration failed. Check the sensors and try again.");
    }
  }
  return {
    halves,
    history,
    now,
    busy,
    run,
    failed,
    message,
    clear: () => setMessage(""),
  };
}
