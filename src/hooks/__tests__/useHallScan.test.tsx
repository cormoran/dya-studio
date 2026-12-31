import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { ZMKAppContext } from "@cormoran/zmk-studio-react-hook";
import {
  Request,
  Response,
  Snapshot,
  Thresholds,
} from "../../proto/cormoran/hall/hall";
import { hallPositions, useHallScan } from "../useHallScan";

const mockCall = jest.fn(async (req: Request) => {
  const thresholds = Thresholds.create({
    primary: req.set?.primary || 25,
    globalPrimary: 25,
    primaryOverridden: req.get?.key === 42,
  });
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
const sensors = new Uint8Array(30);
sensors[6] = 3;
sensors[16] = 0;
sensors[26] = 255;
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
      stream: { enabled: false, floor: 0 },
    });
  } finally {
    jest.useRealTimers();
  }
});
