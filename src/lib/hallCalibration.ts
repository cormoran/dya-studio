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
  release?: Map<number, { low: number; high: number }>;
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
  // Only attribute EINVAL to release when we saw the measurement itself.
  // The driver also uses EINVAL for rejected configuration writes.
  const recent =
    prior &&
    prior.layout === layout &&
    prior.count === count &&
    prior.token === token &&
    time - prior.time < 1800
      ? prior
      : undefined;
  const release =
    phase === 2
      ? new Map(
          recent?.phase === 2 && recent.target === target
            ? recent.release
            : undefined,
        )
      : phase === 0 && result === -22
        ? recent?.release
        : undefined;
  const data = new DataView(sensors.buffer, sensors.byteOffset, sensors.length);
  for (let i = 0; i < sensors.length; i += 12) {
    const id = page.firstKey + i / 12;
    const raw = data.getUint16(i, true);
    if (phase === 2 && release && (!target || target === id)) {
      const prev = release.get(id);
      release.set(id, {
        low: Math.min(prev?.low ?? raw, raw),
        high: Math.max(prev?.high ?? raw, raw),
      });
    }
    keys.set(id, {
      time,
      raw,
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
      release,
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

// Diagnostic pages are sampled much less often than the scanner runs.
// A clean page cannot rule out a transient between notifications.
export function releaseSuspects(side: Half) {
  return Array.from(side.release ?? [])
    .filter(
      ([, range]) =>
        range.low === 0 || range.high >= 4095 || range.high - range.low > 256,
    )
    .map(([id]) => id);
}
