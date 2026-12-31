import { Snapshot } from "../../../proto/cormoran/hall/hall";
import { HallHandler } from "../demo-hall";

const create = () => new HallHandler(() => ({ index: 2, count: 55 }));

it("inherits global thresholds, checks both trigger orders and resets on reconnect", () => {
  const hall = create();
  const read = (key: number) => hall.process({ get: { key } }).get?.thresholds;
  const global = (primary: number) =>
    hall.process({ set: { key: 0, primary, extra: undefined } });
  expect(read(1)).toMatchObject({
    primary: 25,
    extra: { threshold: 75 },
    persistent: false,
  });
  expect(global(75).error?.code).toBe(-17);
  expect(global(2).error).toBeDefined();
  expect(read(1)?.primary).toBe(25);
  const extra = { threshold: 20, behaviorId: 10, param1: 4, param2: 0 };
  expect(
    hall.process({ set: { key: 42, primary: 20, extra } }).error,
  ).toBeDefined();
  expect(
    hall.process({ set: { key: 42, primary: 100, extra } }).set,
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
    expect(frames).toHaveLength(7);
    expect(frames[5]).toMatchObject({ layout: 2, count: 15, firstKey: 41 });
    expect(frames[6].sensors[66]).toBe(54);
    frames.length = 0;
    const stream = { enabled: true, floor: 0 };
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
    hall.process({ stream: { enabled: false, floor: 0 } });
    expect(jest.getTimerCount()).toBe(0);
  });
  it("expires and disconnects without leaving background timers", () => {
    const hall = create();
    hall.process({ stream: { enabled: true, floor: 0 } });
    jest.advanceTimersByTime(10001);
    expect(jest.getTimerCount()).toBe(0);
    hall.process({ stream: { enabled: true, floor: 0 } });
    hall.process({ diagnostics: { enabled: true, positionsOnly: true } });
    hall.disconnect();
    expect(jest.getTimerCount()).toBe(0);
  });
});
