import {
  releaseSuspects,
  calibrationPair,
  mergeDiagnostics,
} from "../hallCalibration";
import { Snapshot } from "../../proto/cormoran/hall/hall";

it("validates endpoints after quantization in either direction", () => {
  expect(calibrationPair(1, 64, 64)).toEqual(Uint8Array.of(0, 4));
  expect(calibrationPair(4094, 1, 64)).toEqual(Uint8Array.of(255, 0));
  for (const n of [0, 1, 63, 65.5, NaN, 4095])
    expect(calibrationPair(1, n, 64)).toBeUndefined();
});
it("keeps pages separate by half and resets records on new measurement or write", () => {
  const page = Snapshot.create({
    firstKey: 41,
    count: 8,
    layout: 3,
    sensors: Uint8Array.of(255, 2, 1, 4, 2, 12, 23, 1, 92, 0, 64, 193),
  });
  const first = mergeDiagnostics({}, page, 3, 100);
  expect(first[41]?.keys.get(41)).toEqual({
    time: 100,
    raw: 767,
    up: 1025,
    down: 3074,
    position: 23,
    stored: [1032, 3096],
    level: 92,
    fault: false,
  });
  const second = { ...page, firstKey: 42 };
  expect(mergeDiagnostics(first, second, 3, 150)[41]?.keys.size).toBe(2);
  for (const update of [
    { target: 42 },
    { phase: 3 },
    { token: 1 },
    { count: 7 },
  ]) {
    expect(
      mergeDiagnostics(first, { ...second, ...update }, 3, 150)[41]?.keys.has(
        41,
      ),
    ).toBe(false);
  }
  expect(mergeDiagnostics(first, page, 4, 150)).toBe(first);
  expect(
    mergeDiagnostics(first, { ...page, sensors: new Uint8Array(10) }, 3, 150),
  ).toBe(first);
});

it("attributes -22 to observed release only and keeps sampled candidates for that attempt", () => {
  const frame = (phase: number, values: number[], target = 0) =>
    Snapshot.create({
      firstKey: 41,
      count: 4,
      phase,
      target,
      result: phase === 0 ? -22 : 0,
      sensors: Uint8Array.from(
        values.flatMap((raw) => [raw & 255, raw >> 8, ...Array(10).fill(0)]),
      ),
    });
  const idle = frame(0, [1000, 1000, 1000, 1000]);
  const first = mergeDiagnostics({}, idle, 0, 0);
  expect(first[41]?.release).toBeUndefined();
  const start = mergeDiagnostics(
    first,
    frame(2, [1000, 1000, 0, 4095]),
    0,
    100,
  );
  const next = mergeDiagnostics(
    start,
    frame(2, [1256, 1257, 1000, 1000]),
    0,
    500,
  );
  const failed = mergeDiagnostics(next, idle, 0, 600);
  expect(releaseSuspects(failed[41]!)).toEqual([42, 43, 44]);
  expect(releaseSuspects(mergeDiagnostics(failed, idle, 0, 700)[41]!)).toEqual([
    42, 43, 44,
  ]);
  const retry = mergeDiagnostics(failed, frame(2, [0, 0, 0, 0], 44), 0, 800);
  expect(releaseSuspects(mergeDiagnostics(retry, idle, 0, 1400)[41]!)).toEqual([
    44,
  ]);
  expect(mergeDiagnostics(retry, idle, 0, 3000)[41]?.release).toBeUndefined();
  expect(
    mergeDiagnostics(retry, { ...idle, token: 5 }, 0, 900)[41]?.release,
  ).toBeUndefined();
  expect(
    mergeDiagnostics(retry, frame(3, [1100]), 0, 900)[41]?.release,
  ).toBeUndefined();
});
