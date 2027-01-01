import type { Snapshot } from "../proto/cormoran/hall/hall";

export function pageBase(page: Snapshot, layout: number) {
  const { firstKey, count, sensors } = page;
  const first = firstKey > 40 ? 41 : 1;
  if (
    page.layout !== layout ||
    firstKey < 1 ||
    count > 40 ||
    !sensors.length ||
    sensors.length % 12 ||
    sensors.length > 48 ||
    firstKey + sensors.length / 12 > first + count
  )
    return;
  return first;
}

export type Sensor = {
  time: number;
  raw: number;
  filtered?: number;
  noise?: number;
  status?: number;
  up: number;
  down: number;
  position: number;
  level: number;
  fault: boolean;
  stored: [number, number] | null;
};
export type Half = Omit<
  Snapshot,
  "sensors" | "levels" | "noise" | "filtered" | "contacts" | "status"
> & {
  keys: Map<number, Sensor>;
  time: number;
};
export type Halves = Partial<Record<number, Half>>;

export function mergeDiagnostics(
  old: Halves,
  page: Snapshot,
  layout: number,
  time: number,
): Halves {
  const first = pageBase(page, layout);
  const {
    sensors,
    phase,
    token,
    target,
    count,
    result,
    saved,
    pendingKey,
    minSpan,
  } = page;
  if (!first || sensors[8] === 255) return old;
  const prior = old[first];
  const keys = new Map(
    prior &&
      prior.phase === phase &&
      prior.target === target &&
      prior.token === token &&
      prior.count === count &&
      prior.layout === layout
      ? prior.keys
      : undefined,
  );
  const countRecords = sensors.length / 12;
  const words = (bytes: Uint8Array) =>
    bytes.length === countRecords * 2
      ? new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
      : undefined;
  const filtered = words(page.filtered),
    noise = words(page.noise);
  const data = new DataView(sensors.buffer, sensors.byteOffset, sensors.length);
  for (let i = 0; i < sensors.length; i += 12) {
    keys.set(page.firstKey + i / 12, {
      time,
      filtered: filtered?.getUint16(i / 6, true),
      noise: noise?.getUint16(i / 6, true),
      status:
        page.status.length === countRecords ? page.status[i / 12] : undefined,
      raw: data.getUint16(i, true),
      up: data.getUint16(i + 2, true),
      down: data.getUint16(i + 4, true),
      position: sensors[i + 6],
      level: sensors[i + 8],
      fault: !!sensors[i + 9],
      stored: sensors[i + 7]
        ? [midpoint(sensors[i + 10]), midpoint(sensors[i + 11])]
        : null,
    });
  }
  return {
    ...old,
    [first]: {
      firstKey: first,
      layout,
      count,
      phase,
      token,
      target,
      result,
      saved,
      pendingKey,
      minSpan,
      keys,
      time,
    },
  };
}
export const midpoint = (bin: number) => bin * 16 + 8;
export function calibrationPair(up: number, down: number, minSpan: number) {
  if (![up, down].every((n) => Number.isInteger(n) && n >= 1 && n <= 4094))
    return;
  const pair = Uint8Array.of(up >> 4, down >> 4);
  if (Math.abs(pair[0] - pair[1]) * 16 >= Math.max(1, minSpan)) return pair;
}

// In idle diagnostics target identifies a failed release, not a selection.
export function releaseError(side: Pick<Half, "phase" | "target" | "result">) {
  if (side.phase !== 0 || !side.target) return;
  if (side.result === -11)
    return "Key {{id}} did not settle. Release all keys and try again.";
  if (side.result === -34)
    return "Key {{id}} reached the ADC limit. Check the sensor and wiring.";
}

export function measured(sensor: Sensor) {
  return !!sensor.down && !sensor.fault && sensor.status === 1;
}
export function storedBytes(
  side: Half,
  key: number,
  count: number,
  now: number,
) {
  const bytes = new Uint8Array(count * 2);
  for (let i = 0; i < count; i++) {
    const s = side.keys.get(key + i);
    if (!s || now - s.time >= 1800 || s.level === 255) return;
    if (s.stored)
      bytes.set(
        s.stored.map((v) => v >> 4),
        2 * i,
      );
  }
  return bytes;
}
export function backupJSON(side: Half, now: number) {
  const data = storedBytes(side, side.firstKey, side.count, now);
  if (!data) return;
  const keys = Array.from({ length: side.count }, (_, i) => {
    const [up, down] = data.subarray(i * 2, i * 2 + 2);
    return up || down
      ? { released: midpoint(up), bottom: midpoint(down) }
      : null;
  });
  return JSON.stringify(
    {
      format: "hall-calibration-v1",
      first: side.firstKey,
      layout: side.layout,
      keys,
    },
    null,
    2,
  );
}
export function parseBackup(text: string, side: Half) {
  const doc = JSON.parse(text);
  if (
    doc?.format !== "hall-calibration-v1" ||
    doc.first !== side.firstKey ||
    doc.layout !== side.layout ||
    !Array.isArray(doc.keys) ||
    doc.keys.length !== side.count
  )
    throw new Error();
  const data = new Uint8Array(side.count * 2);
  for (const [i, pair] of doc.keys.entries()) {
    if (pair === null) continue;
    const bytes = calibrationPair(pair.released, pair.bottom, side.minSpan);
    if (!bytes) throw new Error();
    data.set(bytes, i * 2);
  }
  return data;
}
export type CalibrationChange = {
  key: number;
  count: number;
  token: number;
  before: Uint8Array;
  after: Uint8Array;
  redo: boolean;
};
