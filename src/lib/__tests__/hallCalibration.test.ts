import {
  releaseError,
  backupJSON,
  parseBackup,
  measured,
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

it("distinguishes a failed release from an active target or a manual write error", () => {
  const side = { phase: 0, target: 42, result: -11 };
  expect(releaseError(side)).toContain("settle");
  expect(releaseError({ ...side, result: -34 })).toContain("ADC");
  expect(releaseError({ ...side, phase: 3 })).toBeUndefined();
  expect(releaseError({ ...side, target: 0, result: -34 })).toBeUndefined();
  expect(releaseError({ ...side, result: -22 })).toBeUndefined();
});

it("decodes diagnostic arrays and validates an entire side before restoring", () => {
  const sensors = new Uint8Array(24);
  sensors.set([1, 0, 8, 4, 8, 12, 5, 1, 60, 0, 64, 192]);
  const page = Snapshot.create({
    firstKey: 41,
    count: 2,
    layout: 3,
    sensors,
    minSpan: 64,
    filtered: Uint8Array.of(1, 8, 1, 2),
    noise: Uint8Array.of(45, 1, 3, 0),
    status: Uint8Array.of(1, 6),
  });
  const side = mergeDiagnostics({}, page, 3, 0)[41]!;
  const key = side.keys.get(41)!;
  expect(key).toMatchObject({ filtered: 2049, noise: 301, status: 1 });
  expect(measured(key)).toBe(true);
  expect(measured({ ...key, status: 6 })).toBe(false);
  expect(backupJSON(side, 1800)).toBeUndefined();
  const json = backupJSON(side, 100)!;
  expect(parseBackup(json, side)).toEqual(Uint8Array.of(64, 192, 0, 0));
  for (const update of [
    { first: 1 },
    { layout: 2 },
    { keys: [null] },
    { keys: [null, { released: 1000, bottom: 1020 }] },
  ]) {
    expect(() =>
      parseBackup(JSON.stringify({ ...JSON.parse(json), ...update }), side),
    ).toThrow();
  }
  expect(
    mergeDiagnostics(
      {},
      { ...page, count: 5, sensors: new Uint8Array(60) },
      3,
      0,
    ),
  ).toEqual({});
});
