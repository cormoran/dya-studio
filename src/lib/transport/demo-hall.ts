import {
  Tuning,
  type Request,
  type Polarity,
  type Response,
  type SetRequest,
  Snapshot,
  type Thresholds,
} from "../../proto/cormoran/hall/hall";

export const DEMO_HALL_INDEX = 18;
export const DEMO_HALL_IDENTIFIER = "cormoran__hall";

const valid = (value: number) =>
  Number.isInteger(value) && value >= 3 && value <= 100;
const invalid = { error: { code: -22 } };

export class HallHandler {
  private tuning = Tuning.create({
    hysteresis: 2,
    curve25: 25,
    curve50: 50,
    curve75: 75,
  });
  private rapid = new Map<number, Pick<Tuning, "press" | "release">>();
  private interval = 50;
  private global = 25;
  private polarity: Polarity = 0;
  private layouts = new Map<number, Map<number, Uint8Array>>();
  private currentLayout?: number;
  private get profiles() {
    const { index } = this.layout();
    let profiles = this.layouts.get(index);
    if (!profiles) {
      profiles = new Map();
      this.layouts.set(index, profiles);
    }
    return profiles;
  }
  private syncLayout() {
    const { index } = this.layout();
    if (index !== this.currentLayout) {
      this.draft = undefined;
      this.tokens.clear();
      this.currentLayout = index;
    }
    if (this.draft && Date.now() - this.draft.start >= 180000)
      this.draft = undefined;
  }
  private tokens = new Map<number, number>();
  private draft?: { first: number; target: number; start: number };
  private monitor?: ReturnType<typeof setInterval>;
  private monitorExpiry?: ReturnType<typeof setTimeout>;
  private step = 0;
  private overrides = new Map<number, SetRequest>([
    // Demonstrate both trigger colors immediately with an extra Left Shift.
    [
      1,
      {
        key: 1,
        primary: 0,
        polarity: 0,
        extra: {
          exclusiveMs: 0,
          threshold: 75,
          behaviorId: 10,
          param1: 0xe1,
          param2: 0,
        },
      },
    ],
  ]);
  private stream?: ReturnType<typeof setInterval>;
  private expiry?: ReturnType<typeof setTimeout>;
  private diagnostics?: ReturnType<typeof setTimeout>;
  private pressed = new Set<number>();
  private tick = 0;
  private states = new Map<
    number,
    { peak: number; extra: boolean; since?: number; choice?: number }
  >();
  private floor = 0;
  private notify?: (payload: Uint8Array) => void;
  private keyEvent?: (position: number, pressed: boolean) => void;

  private readonly layout: () => { index: number; count: number };
  constructor(layout: HallHandler["layout"]) {
    this.layout = layout;
  }

  subscribe(
    notify: (payload: Uint8Array) => void,
    keyEvent: (position: number, pressed: boolean) => void,
  ) {
    this.notify = notify;
    this.keyEvent = keyEvent;
  }

  private thresholds(key: number): Thresholds {
    const record = this.overrides.get(key);
    return {
      primary: record?.primary || this.global,
      globalPrimary: this.global,
      primaryOverridden: !!record?.primary,
      overridden: !!record,
      extra: record?.extra,
      persistent: false,
      polarity: key ? (record?.polarity ?? 0) : this.polarity,
      globalPolarity: this.polarity,
    };
  }

  process(request: Request): Response {
    const { get, set, clear, diagnostics, stream } = request;
    const key = get?.key ?? set?.key ?? clear?.key;
    if (key !== undefined && key > 80) return invalid;
    const id = request.getTuning?.key ?? request.setTuning?.key;
    if (id !== undefined) {
      if (id > 80) return invalid;
      if (request.setTuning) {
        const v = request.setTuning.tuning;
        if (v && (v.press > 15 || v.release > 15 || !!v.press !== !!v.release))
          return invalid;
        if (!id) {
          if (
            !v ||
            v.filter > 3 ||
            v.top > 30 ||
            v.bottom > 30 ||
            v.hysteresis < 1 ||
            v.hysteresis > 10 ||
            v.curve25 < 1 ||
            v.curve75 > 99 ||
            v.curve25 >= v.curve50 ||
            v.curve50 >= v.curve75 ||
            (v.strokeUm && (v.strokeUm < 1000 || v.strokeUm > 10000))
          )
            return invalid;
          this.tuning = v;
        } else if (v)
          this.rapid.set(id, { press: v.press, release: v.release });
        else this.rapid.delete(id);
      }
      const result = {
        tuning: { ...this.tuning, ...this.rapid.get(id) },
        overridden: this.rapid.has(id),
      };
      return request.setTuning ? { setTuning: result } : { getTuning: result };
    }
    if (get) return { get: { thresholds: this.thresholds(get.key) } };
    if (clear) {
      if (!clear.key) return invalid;
      this.overrides.delete(clear.key);
      return { clear: { thresholds: this.thresholds(clear.key) } };
    }
    if (set) {
      const { key, primary, extra } = set;
      if (!key) {
        if (extra || !valid(primary)) return invalid;
        for (const entry of this.overrides.values()) {
          if (!entry.primary && entry.extra?.threshold === primary)
            return { error: { code: -17 } };
        }
        this.global = primary;
        this.polarity = set.polarity;
      } else {
        if (primary && !valid(primary)) return invalid;
        if (
          extra &&
          (extra.exclusiveMs > 250 ||
            !valid(extra.threshold) ||
            extra.threshold === (primary || this.global))
        )
          return invalid;
        if (!primary && !extra && !set.polarity) this.overrides.delete(key);
        else this.overrides.set(key, set);
      }
      return { set: { thresholds: this.thresholds(key) } };
    }
    if (diagnostics) {
      clearTimeout(this.diagnostics);
      this.stopMonitor();
      if (diagnostics.enabled) {
        if (diagnostics.positionsOnly)
          this.diagnostics = setTimeout(() => this.positions(true), 0);
        else {
          this.monitor = setInterval(() => this.positions(false), 150);
          this.monitorExpiry = setTimeout(() => this.stopMonitor(), 10000);
        }
      }
      return { diagnostics: {} };
    }
    if (stream) {
      const intervalMs = stream.intervalMs || 50;
      if (stream.floor > 100 || intervalMs < 25 || intervalMs > 250)
        return invalid;
      if (this.interval !== intervalMs) this.stop();
      this.interval = intervalMs;
      this.floor = stream.floor;
      if (stream.enabled) {
        this.stream ??= setInterval(() => this.sample(), intervalMs);
        clearTimeout(this.expiry);
        this.expiry = setTimeout(() => this.stop(), 10000);
      } else this.stop();
      return { stream: { ...stream, intervalMs } };
    }
    return this.calibrate(request);
  }

  private count(first: number) {
    return Math.min(40, this.layout().count - first + 1);
  }
  private calibrate({
    startCalibration: start,
    saveCalibration: save,
    cancelCalibration: cancel,
    setCalibration: edit,
  }: Request): Response {
    this.syncLayout();
    if (edit) {
      const { key, layout, count, endpoints, token } = edit;
      const first = key > 40 ? 41 : 1;
      if (
        this.draft ||
        !token ||
        key < 1 ||
        key + endpoints.length / 2 > first + count ||
        count !== this.count(first) ||
        layout !== this.layout().index ||
        !endpoints.length ||
        endpoints.length % 2
      )
        return invalid;
      for (let i = 0; i < endpoints.length; i += 2)
        if (
          (endpoints[i] || endpoints[i + 1]) &&
          Math.abs(endpoints[i] - endpoints[i + 1]) < 4
        )
          return invalid;
      for (let i = 0; i < endpoints.length; i += 2) {
        if (!endpoints[i] && !endpoints[i + 1])
          this.profiles.delete(key + i / 2);
        else this.profiles.set(key + i / 2, endpoints.slice(i, i + 2));
      }
      this.tokens.set(first, token);
      return { setCalibration: {} };
    }
    const first = (start ?? save ?? cancel)?.firstKey;
    if (!first || ![1, 41].includes(first) || this.count(first) < 1)
      return invalid;
    if (start) {
      if (
        this.draft ||
        start.layout !== this.layout().index ||
        (start.key &&
          (start.key < first || start.key >= first + this.count(first)))
      )
        return invalid;
      this.draft = { first, target: start.key, start: Date.now() };
      this.tokens.delete(first);
      return { startCalibration: {} };
    }
    if (this.draft?.first !== first) return invalid;
    if (save) {
      const { target } = this.draft;
      const total = target ? 1 : this.count(first);
      if (this.captured() < 1 || (!save.partial && this.captured() < total))
        return invalid;
      for (let i = 0; i < Math.min(total, this.captured()); i++)
        this.profiles.set((target || first) + i, Uint8Array.of(64, 192));
    }
    this.draft = undefined;
    return save ? { saveCalibration: {} } : { cancelCalibration: {} };
  }
  private captured() {
    return this.draft
      ? Math.floor((Date.now() - this.draft.start - 500) / 180)
      : -1;
  }
  private stopMonitor() {
    clearInterval(this.monitor);
    clearTimeout(this.monitorExpiry);
    this.monitor = undefined;
  }
  private send(snapshot: Partial<Snapshot>) {
    this.notify?.(Snapshot.encode(Snapshot.create(snapshot)).finish());
  }

  private positions(positionsOnly: boolean) {
    this.syncLayout();
    for (const first of [1, 41]) {
      const count = this.count(first);
      const draft = this.draft?.first === first ? this.draft : undefined;
      const target = draft?.target ?? 0;
      const phase = draft ? (this.captured() < 0 ? 2 : 3) : 0;
      const ids = Array.from({ length: count }, (_, i) => first + i);
      for (let start = 0; start < count; start += 4) {
        const sensors = new Uint8Array(Math.min(4, count - start) * 12);
        const status = new Uint8Array(sensors.length / 12),
          filtered = new Uint8Array(status.length * 2),
          noise = new Uint8Array(status.length * 2);
        const data = new DataView(sensors.buffer);
        for (let i = 0; i < sensors.length; i += 12) {
          const offset = start + i / 12;
          const key = first + offset;
          sensors[i + 6] = key - 1;
          if (positionsOnly) {
            sensors[i + 8] = 255;
            continue;
          }
          const stored = this.profiles.get(key);
          const measuring = phase === 3 && (!target || target === key);
          const done = this.captured() > (target ? 0 : offset);
          const up = measuring ? 1032 : (stored?.[0] ?? 64) * 16 + 8;
          const down = measuring
            ? done
              ? 3080
              : 0
            : (stored?.[1] ?? 192) * 16 + 8;
          const level = phase
            ? measuring && done
              ? 100
              : 0
            : Math.max(
                0,
                100 - Math.abs(((this.step + key * 3) % 32) - 12) * 10,
              );
          data.setUint16(i, Math.round(up + ((down - up) * level) / 100), true);
          data.setUint16(i + 2, up, true);
          data.setUint16(i + 4, down, true);
          sensors[i + 8] = level;
          status[i / 12] = measuring && !done ? 6 : 1;
          filtered.set(sensors.subarray(i, i + 2), i / 6);
          noise[i / 6] = 12;
          if (stored) {
            sensors[i + 7] = 1;
            sensors.set(stored, i + 10);
          }
        }
        this.send({
          firstKey: first + start,
          count,
          layout: this.layout().index,
          sensors,
          status,
          noise,
          filtered,
          phase,
          target,
          minSpan: 64,
          token: this.tokens.get(first),
          saved: ids.every((id) => this.profiles.has(id)),
        });
      }
    }
    this.step++;
  }

  private sample() {
    const count = Math.min(this.layout().count, 80);
    // Stagger presses by half a second. Each travels down for one second
    // and back up for one second, including both endpoints.
    const period = Math.max(count * 10, 40);
    for (let start = 0; start < count; start += 40) {
      const contacts = new Uint8Array(
        Math.ceil(Math.min(40, count - start) / 4),
      );
      const levels = new Uint8Array(Math.min(40, count - start));
      for (let i = 0; i < levels.length; i++) {
        const position = start + i;
        const phase = (this.tick - position * 10) % period;
        const raw = Math.max(0, 100 - Math.abs(phase - 20) * 5);
        const { top, bottom, curve25, curve50, curve75, hysteresis } =
          this.tuning;
        const points = [0, curve25, curve50, curve75, 100];
        const j = Math.min(3, Math.floor(raw / 25));
        const curved =
          points[j] + ((points[j + 1] - points[j]) * (raw - j * 25)) / 25;
        const level = Math.min(
          100,
          Math.max(
            0,
            Math.round(((curved - top) * 100) / (100 - top - bottom)),
          ),
        );
        levels[i] = level >= this.floor ? level : 255;
        const primary =
          this.overrides.get(position + 1)?.primary || this.global;
        const held = this.pressed.has(position);
        const tuning = this.rapid.get(position + 1) ?? this.tuning;
        const extra = this.overrides.get(position + 1)?.extra;
        const state = this.states.get(position) ?? { peak: 0, extra: false };
        this.states.set(position, state);
        let pressed = level > 0 && level + (held ? hysteresis : 0) >= primary;
        if (tuning.press) {
          if (!level) state.peak = 0;
          else if (state.peak) {
            state.peak = held
              ? Math.max(state.peak, level)
              : Math.min(state.peak, level);
            pressed = held
              ? state.peak - level < tuning.release
              : level - state.peak >= tuning.press || level === 100;
          }
          if (pressed !== held) state.peak = level;
        }
        let second =
          !!extra &&
          level > 0 &&
          level + (state.extra ? hysteresis : 0) >= extra.threshold;
        if (extra?.exclusiveMs) {
          const shallow = Math.min(primary, extra.threshold);
          const deep = Math.max(primary, extra.threshold);
          const now = this.tick * 50;
          if (level >= shallow) state.since ??= now;
          if (!level || level + hysteresis < shallow) {
            state.since = undefined;
            state.choice = undefined;
          }
          if (state.since !== undefined) {
            if (now - state.since >= extra.exclusiveMs)
              state.choice ??= shallow;
            else if (level >= deep) state.choice ??= deep;
          }
          pressed = pressed && state.choice === primary;
          second = second && state.choice === extra.threshold;
        }
        state.extra = second;
        if (level >= this.floor)
          contacts[i >> 2] |=
            (Number(pressed) + Number(second) * 2) << (2 * (i % 4));
        if (held !== pressed) {
          if (pressed) this.pressed.add(position);
          else this.pressed.delete(position);
          this.keyEvent?.(position, pressed);
        }
      }
      this.send({ firstKey: start + 1, levels, contacts });
    }
    this.tick += this.interval / 50;
  }

  private stop() {
    clearInterval(this.stream);
    this.stream = undefined;
    clearTimeout(this.expiry);
    this.tick = 0;
    this.states.clear();
    for (const position of this.pressed) this.keyEvent?.(position, false);
    this.pressed.clear();
  }

  disconnect() {
    this.stopMonitor();
    this.draft = undefined;
    clearTimeout(this.diagnostics);
    this.keyEvent = undefined;
    this.notify = undefined;
    this.stop();
  }
}
