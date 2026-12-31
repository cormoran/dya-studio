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
    sensors.length > 72 ||
    firstKey + sensors.length / 12 > first + count
  )
    return;
  return first;
}

export type Sensor = {
  time: number;
  raw: number;
  up: number;
  down: number;
  position: number;
  level: number;
  fault: boolean;
  stored: [number, number] | null;
};
type Half = Omit<Snapshot, "sensors" | "levels"> & {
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
  const data = new DataView(sensors.buffer, sensors.byteOffset, sensors.length);
  for (let i = 0; i < sensors.length; i += 12) {
    keys.set(page.firstKey + i / 12, {
      time,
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
