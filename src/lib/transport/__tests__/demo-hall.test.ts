import { Snapshot } from "../../../proto/cormoran/hall/hall";
import { HallHandler } from "../demo-hall";

const create = () => new HallHandler(() => ({ index: 2, count: 55 }));

it("inherits global thresholds, checks both trigger orders and resets on reconnect", () => {
  const hall = create();
  const read = (key: number) => hall.process({ get: { key } }).get?.thresholds;
  const global = (primary: number) =>
    hall.process({ set: { polarity: 0, key: 0, primary, extra: undefined } });
  expect(read(1)).toMatchObject({
    primary: 25,
    extra: { threshold: 75 },
    persistent: false,
  });
  expect(global(75).error?.code).toBe(-17);
  expect(global(2).error).toBeDefined();
  expect(read(1)?.primary).toBe(25);
  const extra = {
    exclusiveMs: 0,
    threshold: 20,
    behaviorId: 10,
    param1: 4,
    param2: 0,
  };
  expect(
    hall.process({ set: { polarity: 0, key: 42, primary: 20, extra } }).error,
  ).toBeDefined();
  expect(
    hall.process({ set: { polarity: 0, key: 42, primary: 100, extra } }).set,
  ).toBeDefined();
  expect(global(50).set).toBeDefined();
  expect(read(1)?.primary).toBe(50);
  expect(read(42)).toMatchObject({ primary: 100, extra });
  expect(hall.process({ clear: { key: 42 } }).clear?.thresholds).toMatchObject({
    primary: 50,
    overridden: false,
  });
  expect(create().process({ get: { key: 0 } }).get?.thresholds?.primary).toBe(
    25,
  );
});

describe("Hall notifications", () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });
  it("maps both halves and synchronizes input events with travel across renewals", () => {
    const hall = create();
    const frames: Snapshot[] = [];
    const keyEvent = jest.fn();
    hall.subscribe((data) => frames.push(Snapshot.decode(data)), keyEvent);
    hall.process({ diagnostics: { enabled: true, positionsOnly: true } });
    jest.advanceTimersByTime(1);
    expect(frames).toHaveLength(14);
    expect(frames[10]).toMatchObject({ layout: 2, count: 15, firstKey: 41 });
    expect(frames[13].sensors[30]).toBe(54);
    frames.length = 0;
    const stream = { enabled: true, floor: 0, intervalMs: 50 };
    hall.process({ stream });
    jest.advanceTimersByTime(250);
    expect(frames[8].levels[0]).toBe(20);
    expect(keyEvent).not.toHaveBeenCalled();
    hall.process({ stream });
    jest.advanceTimersByTime(50);
    expect(keyEvent).toHaveBeenCalledWith(0, true);
    expect(frames[10].levels[0]).toBe(25);
    expect(frames[11].firstKey).toBe(41);
    jest.advanceTimersByTime(750);
    expect(frames[40].levels[0]).toBe(100);
    jest.advanceTimersByTime(1000);
    expect(frames[80].levels[0]).toBe(0);
    expect(keyEvent).toHaveBeenCalledWith(0, false);
    hall.process({ stream: { enabled: false, floor: 0, intervalMs: 50 } });
    expect(jest.getTimerCount()).toBe(0);
  });
  it("hides contacts below the reporting floor without suppressing input", () => {
    const hall = create();
    const frames: Snapshot[] = [];
    const keyEvent = jest.fn();
    hall.subscribe((data) => frames.push(Snapshot.decode(data)), keyEvent);
    hall.process({ stream: { enabled: true, floor: 80, intervalMs: 50 } });
    jest.advanceTimersByTime(850);
    expect(keyEvent).toHaveBeenCalledWith(0, true);
    expect(frames[30].levels[0]).toBe(255);
    expect(frames[30].contacts[0] & 3).toBe(0);
    expect(frames[32].levels[0]).toBe(80);
    expect(frames[32].contacts[0] & 3).toBe(3);
    hall.disconnect();
  });
  it("expires and disconnects without leaving background timers", () => {
    const hall = create();
    hall.process({ stream: { enabled: true, floor: 0, intervalMs: 50 } });
    jest.advanceTimersByTime(10001);
    expect(jest.getTimerCount()).toBe(0);
    hall.process({ stream: { enabled: true, floor: 0, intervalMs: 50 } });
    hall.process({ diagnostics: { enabled: true, positionsOnly: true } });
    hall.disconnect();
    expect(jest.getTimerCount()).toBe(0);
  });
});

it("calibrates a half, cancels a single capture and edits only the selected switch per layout", () => {
  jest.useFakeTimers();
  let index = 2;
  const hall = new HallHandler(() => ({ index, count: 55 }));
  try {
    let last: Snapshot | undefined;
    hall.subscribe((data) => {
      const page = Snapshot.decode(data);
      if (page.firstKey === 41) last = page;
    }, jest.fn());
    hall.process({ diagnostics: { enabled: true, positionsOnly: false } });
    const firstKey = 41;
    const startCalibration = { firstKey, key: 0, layout: index };
    hall.process({ startCalibration });
    jest.advanceTimersByTime(200);
    expect(last).toMatchObject({ phase: 2, saved: false });
    expect(
      hall.process({ saveCalibration: { firstKey, partial: false } }).error,
    ).toBeDefined();
    jest.advanceTimersByTime(3300);
    expect(last).toMatchObject({ phase: 3, saved: false });
    expect(
      hall.process({ saveCalibration: { firstKey, partial: false } })
        .saveCalibration,
    ).toBeDefined();
    jest.advanceTimersByTime(150);
    expect(last).toMatchObject({ phase: 0, saved: true });
    const setCalibration = {
      key: 42,
      layout: index,
      count: 15,
      token: 37,
      endpoints: Uint8Array.of(193, 63),
    };
    hall.process({ setCalibration });
    jest.advanceTimersByTime(150);
    expect(last?.token).toBe(37);
    expect(last?.sensors.slice(22, 24)).toEqual(setCalibration.endpoints);
    hall.process({ startCalibration: { ...startCalibration, key: 42 } });
    jest.advanceTimersByTime(900);
    expect(last).toMatchObject({ phase: 3, target: 42 });
    hall.process({ cancelCalibration: { firstKey } });
    jest.advanceTimersByTime(150);
    expect(last?.sensors.slice(22, 24)).toEqual(setCalibration.endpoints);
    index = 3;
    jest.advanceTimersByTime(150);
    expect(last?.saved).toBe(false);
    expect(hall.process({ setCalibration }).error).toBeDefined();
    index = 2;
    hall.process({
      setCalibration: {
        ...setCalibration,
        token: 38,
        endpoints: Uint8Array.of(0, 0),
      },
    });
    jest.advanceTimersByTime(150);
    expect(last?.token).toBe(38);
    expect(last?.sensors[7]).toBe(1);
    expect(last?.sensors[19]).toBe(0);
    hall.disconnect();
    expect(jest.getTimerCount()).toBe(0);
  } finally {
    jest.useRealTimers();
  }
});
it("keeps explicit Rapid Trigger off distinct from inheritance", () => {
  const hall = create();
  const tuning = hall.process({ getTuning: { key: 0 } }).getTuning!.tuning!;
  expect(
    hall.process({ setTuning: { key: 0, tuning: { ...tuning, press: 5 } } })
      .error,
  ).toBeDefined();
  hall.process({
    setTuning: {
      key: 0,
      tuning: { ...tuning, press: 4, release: 6, filter: 3 },
    },
  });
  const key = 42;
  expect(hall.process({ setTuning: { key, tuning } }).setTuning).toMatchObject({
    overridden: true,
    tuning: { press: 0, release: 0, filter: 3 },
  });
  expect(
    hall.process({ setTuning: { key, tuning: undefined } }).setTuning,
  ).toMatchObject({ overridden: false, tuning: { press: 4, release: 6 } });
});
it("preserves unmeasured switches on partial save and rejects invalid bulk edits atomically", () => {
  jest.useFakeTimers();
  const hall = create();
  try {
    let last: Snapshot | undefined;
    hall.subscribe((data) => {
      const s = Snapshot.decode(data);
      if (s.firstKey === 41) last = s;
    }, jest.fn());
    const edit = {
      key: 41,
      count: 15,
      layout: 2,
      token: 4,
      endpoints: Uint8Array.of(0, 0, 210, 70),
    };
    hall.process({ setCalibration: edit });
    expect(
      hall.process({
        setCalibration: { ...edit, endpoints: Uint8Array.of(0, 0, 0, 0, 3, 4) },
      }).error,
    ).toBeDefined();
    hall.process({ diagnostics: { enabled: true, positionsOnly: false } });
    hall.process({ startCalibration: { firstKey: 41, layout: 2, key: 0 } });
    jest.advanceTimersByTime(700);
    expect(
      hall.process({ saveCalibration: { firstKey: 41, partial: true } })
        .saveCalibration,
    ).toBeDefined();
    jest.advanceTimersByTime(200);
    expect(last?.sensors.slice(10, 12)).toEqual(Uint8Array.of(64, 192));
    expect(last?.sensors.slice(22, 24)).toEqual(Uint8Array.of(210, 70));
  } finally {
    hall.disconnect();
    jest.useRealTimers();
  }
});
