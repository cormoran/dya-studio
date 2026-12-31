import {
  type Request,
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
  private global = 25;
  private overrides = new Map<number, SetRequest>([
    // Demonstrate both trigger colors immediately with an extra Left Shift.
    [
      1,
      {
        key: 1,
        primary: 0,
        extra: { threshold: 75, behaviorId: 10, param1: 0xe1, param2: 0 },
      },
    ],
  ]);
  private stream?: ReturnType<typeof setInterval>;
  private expiry?: ReturnType<typeof setTimeout>;
  private diagnostics?: ReturnType<typeof setTimeout>;
  private pressed = new Set<number>();
  private tick = 0;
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
    };
  }

  process(request: Request): Response {
    const { get, set, clear, diagnostics, stream } = request;
    const key = get?.key ?? set?.key ?? clear?.key;
    if (key !== undefined && key > 80) return invalid;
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
      } else {
        if (primary && !valid(primary)) return invalid;
        if (
          extra &&
          (!valid(extra.threshold) ||
            extra.threshold === (primary || this.global))
        )
          return invalid;
        if (!primary && !extra) this.overrides.delete(key);
        else this.overrides.set(key, set);
      }
      return { set: { thresholds: this.thresholds(key) } };
    }
    if (diagnostics) {
      clearTimeout(this.diagnostics);
      if (diagnostics.enabled)
        this.diagnostics = setTimeout(() => this.positions(), 0);
      return { diagnostics: {} };
    }
    if (stream) {
      if (stream.floor > 100) return invalid;
      this.floor = stream.floor;
      if (stream.enabled) {
        this.stream ??= setInterval(() => this.sample(), 50);
        clearTimeout(this.expiry);
        this.expiry = setTimeout(() => this.stop(), 10000);
      } else this.stop();
      return { stream };
    }
    return invalid;
  }

  private send(snapshot: Partial<Snapshot>) {
    this.notify?.(Snapshot.encode(Snapshot.create(snapshot)).finish());
  }

  private positions() {
    const { index, count } = this.layout();
    for (let start = 0; start < Math.min(count, 80); start += 8) {
      const sensors = new Uint8Array(Math.min(8, count - start) * 10);
      for (let i = 0; i < sensors.length; i += 10)
        sensors[i + 6] = start + i / 10;
      this.send({
        firstKey: start + 1,
        count: Math.min(40, count - (start >= 40 ? 40 : 0)),
        layout: index,
        sensors,
      });
    }
  }

  private sample() {
    const count = Math.min(this.layout().count, 80);
    // Stagger presses by half a second. Each travels down for one second
    // and back up for one second, including both endpoints.
    const period = Math.max(count * 10, 40);
    for (let start = 0; start < count; start += 40) {
      const levels = new Uint8Array(Math.min(40, count - start));
      for (let i = 0; i < levels.length; i++) {
        const position = start + i;
        const phase = (this.tick - position * 10) % period;
        const level = Math.max(0, 100 - Math.abs(phase - 20) * 5);
        levels[i] = level >= this.floor ? level : 0;
        const primary =
          this.overrides.get(position + 1)?.primary || this.global;
        const held = this.pressed.has(position);
        const pressed = level >= (held ? primary - 2 : primary);
        if (held !== pressed) {
          if (pressed) this.pressed.add(position);
          else this.pressed.delete(position);
          this.keyEvent?.(position, pressed);
        }
      }
      this.send({ firstKey: start + 1, levels });
    }
    this.tick++;
  }

  private stop() {
    clearInterval(this.stream);
    this.stream = undefined;
    clearTimeout(this.expiry);
    this.tick = 0;
    for (const position of this.pressed) this.keyEvent?.(position, false);
    this.pressed.clear();
  }

  disconnect() {
    clearTimeout(this.diagnostics);
    this.keyEvent = undefined;
    this.notify = undefined;
    this.stop();
  }
}
