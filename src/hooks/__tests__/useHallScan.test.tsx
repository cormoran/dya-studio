import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { ZMKAppContext } from "@cormoran/zmk-studio-react-hook";
import {
  Request,
  Response,
  Snapshot,
  Thresholds,
} from "../../proto/cormoran/hall/hall";
import { useHallCalibration } from "../useHallCalibration";
import { hallPositions, useHallScan } from "../useHallScan";

const mockCall = jest.fn(async (req: Request) => {
  const thresholds = Thresholds.create({
    primary: req.set?.primary || 25,
    globalPrimary: 25,
    primaryOverridden: req.get?.key === 42,
  });
  if (req.setCalibration) return Response.create({ setCalibration: {} });
  return Response.create(
    req.get
      ? { get: { thresholds } }
      : req.set
        ? { set: { thresholds } }
        : req.clear
          ? { clear: { thresholds } }
          : req.stream
            ? { stream: req.stream }
            : { diagnostics: {} },
  );
});
jest.mock("../useCustomSubsystem", () => ({
  useCustomSubsystem: (identifier: string) => ({
    ready: identifier === "cormoran__hall",
    subsystem: { index: 4 },
    call: mockCall,
  }),
}));

type Notify = (value: { payload: Uint8Array }) => void;
const callbacks = new Set<Notify>();
const app = {
  onNotification: ({ callback }: { callback: Notify }) => {
    callbacks.add(callback);
    return () => callbacks.delete(callback);
  },
};
function wrapper({ children }: { children: ReactNode }) {
  return (
    <ZMKAppContext.Provider value={app as never}>
      {children}
    </ZMKAppContext.Provider>
  );
}
function send(value: Partial<Snapshot>) {
  const payload = Snapshot.encode(Snapshot.create(value)).finish();
  for (const callback of callbacks) callback({ payload });
}
const sensors = new Uint8Array(36);
sensors[6] = 3;
sensors[18] = 0;
sensors[30] = 255;
const page = Snapshot.create({ firstKey: 41, count: 3, layout: 1, sensors });

it("uses the active transform and rejects malformed or stale diagnostic pages", () => {
  expect([...hallPositions(page, 1, 4)]).toEqual([
    [3, 41],
    [0, 42],
  ]);
  expect(hallPositions(page, 0, 4).size).toBe(0);
  expect(hallPositions({ ...page, count: 2 }, 1, 4).size).toBe(0);
  expect(hallPositions({ ...page, sensors: sensors.slice(1) }, 1, 4).size).toBe(
    0,
  );
});

it("discovers positions once, propagates global changes only to inheriting keys and clears overrides", async () => {
  const { result, rerender } = renderHook(
    (layout) => useHallScan(true, layout, 4, false),
    { wrapper, initialProps: 1 },
  );
  await act(async () => {});
  expect(mockCall).toHaveBeenCalledWith({
    diagnostics: { enabled: true, positionsOnly: true },
  });
  await act(async () => {
    send(page);
    send(page);
  });
  expect(result.current.current?.keys.get(0)?.id).toBe(42);
  expect(mockCall.mock.calls.filter(([r]) => r.get?.key === 41)).toHaveLength(
    1,
  );
  await act(async () => result.current.apply(0, 40, undefined));
  expect(result.current.current?.keys.get(3)?.value.primary).toBe(40);
  expect(result.current.current?.keys.get(0)?.value.primary).toBe(25);
  await act(async () => result.current.apply(42, 0, undefined));
  expect(mockCall).toHaveBeenCalledWith({ clear: { key: 42 } });
  await act(async () => rerender(0));
  expect(result.current.current?.keys.size).toBe(0);
});

it("renews the lease and clears stale, fault and stopped levels independently", async () => {
  jest.useFakeTimers();
  try {
    const { result, rerender } = renderHook(
      (active) => useHallScan(active, 1, 4, true),
      { wrapper, initialProps: true },
    );
    await act(async () => {
      send(page);
      send({ firstKey: 1, levels: Uint8Array.of(100) });
    });
    const levels = result.current.session!.levels;
    expect(levels.get(1)).toBe(100);
    act(() => {
      jest.advanceTimersByTime(600);
      send({ firstKey: 41, levels: Uint8Array.of(55, 254, 255) });
      jest.advanceTimersByTime(400);
    });
    expect([1, 41, 42, 43].map(levels.get)).toEqual([0, 55, 0, 0]);
    await act(async () => jest.advanceTimersByTimeAsync(3000));
    expect(mockCall.mock.calls.filter(([r]) => r.stream?.enabled)).toHaveLength(
      2,
    );
    act(() => {
      send({ firstKey: 41, levels: Uint8Array.of(68) });
      rerender(false);
    });
    expect(levels.get(41)).toBe(0);
    expect(callbacks.size).toBe(0);
    expect(mockCall).toHaveBeenCalledWith({
      stream: { enabled: false, floor: 0, intervalMs: 50 },
    });
  } finally {
    jest.useRealTimers();
  }
});

it("waits for the target half and matching token, expires missing replies and stops diagnostics", async () => {
  jest.useFakeTimers();
  const { result, unmount } = renderHook(() => useHallCalibration(1), {
    wrapper,
  });
  try {
    await act(async () => {});
    expect(mockCall).toHaveBeenCalledWith({
      diagnostics: { enabled: true, positionsOnly: false },
    });
    const edit = {
      key: 42,
      layout: 1,
      count: 3,
      token: 99,
      endpoints: Uint8Array.of(64, 192),
    };
    await act(async () => result.current.run(41, "setCalibration", edit));
    act(() => {
      send({ ...page, token: 99, firstKey: 1 });
      send({ ...page, token: 98 });
      send({ ...page, token: 99, layout: 2 });
    });
    expect(result.current.busy).toBe(true);
    act(() => send({ ...page, token: 99 }));
    expect(result.current.message).toBe("Calibration updated.");
    await act(async () =>
      result.current.run(41, "setCalibration", { ...edit, token: 100 }),
    );
    act(() => send({ ...page, token: 100, result: -22 }));
    expect(result.current.message).toContain("failed");
    await act(async () =>
      result.current.run(41, "setCalibration", { ...edit, token: 101 }),
    );
    await act(async () => jest.advanceTimersByTimeAsync(6250));
    expect(result.current.message).toContain("No confirmation");
    expect(result.current.busy).toBe(false);
  } finally {
    unmount();
    jest.useRealTimers();
  }
  expect(mockCall).toHaveBeenLastCalledWith({
    diagnostics: { enabled: false, positionsOnly: false },
  });
  expect(callbacks.size).toBe(0);
});

it("tracks contact-only changes and switches the reporting floor and rate", async () => {
  const { result, unmount } = renderHook(() => useHallScan(true, 1, 4, true), {
    wrapper,
  });
  await act(async () => {});
  const levels = result.current.session!.levels;
  const samples = { firstKey: 41, levels: Uint8Array.of(30, 40, 50, 60, 70) };
  act(() => send({ ...samples, contacts: Uint8Array.of(0b11100100, 1) }));
  expect([41, 42, 43, 44, 45].map((k) => levels.sample(k) >> 8)).toEqual([
    0, 1, 2, 3, 1,
  ]);
  act(() => send({ ...samples, contacts: Uint8Array.of(0, 0) }));
  expect(levels.sample(44)).toBe(60);
  await act(async () =>
    result.current.setReport({ floor: 5, intervalMs: 120 }),
  );
  expect(mockCall).toHaveBeenCalledWith({
    stream: { enabled: true, floor: 5, intervalMs: 120 },
  });
  unmount();
});
