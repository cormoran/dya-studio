import { test } from "node:test";
import assert from "node:assert/strict";
import { checkFixture } from "./fixture.ts";

const rev = "1".repeat(40),
  image = "a".repeat(64);
const sample = () => ({
  device: "DYA2 Studio Test",
  transport: "usb",
  revision: rev,
  imageSha256: image,
  layer: "Base",
  bindings: [
    "A",
    "B",
    "C",
    "&mo 1",
    "&rmacro 0",
    "&rtd 0",
    ...Array(80).fill("None"),
  ],
  dirty: false,
  unlocked: true,
});
function driver() {
  let restored = 0,
    writes = 0,
    boots = 0;
  const current = sample();
  return {
    current,
    counts: () => [writes, boots, restored],
    verifyLeaseAndBackup: async () => true,
    readBase: async () => structuredClone(current),
    selectKey: async (i, key) => {
      writes++;
      current.bindings[i] = key;
      current.dirty = true;
    },
    saveAndObserveSaved: async () => {
      current.dirty = false;
      return true;
    },
    rebootAndReconnect: async () => {
      boots++;
      return true;
    },
    restoreAndVerify: async () => {
      restored++;
      return true;
    },
  };
}
test("focused checks read the fixture twice without saving or booting", async () => {
  const d = driver();
  const report = await checkFixture(d, rev, image, "focused");
  assert.equal(report.steps.length, 2);
  assert.deepEqual(d.counts(), [0, 0, 1]);
});
test("a dirty, incomplete or different fixture cannot be edited", async () => {
  for (const patch of [
    { dirty: true },
    { device: "Demo" },
    { bindings: ["A", "B", "C"] },
    { revision: "0".repeat(40) },
    { imageSha256: "0".repeat(64) },
  ]) {
    const d = driver();
    Object.assign(d.current, patch);
    await assert.rejects(checkFixture(d, rev, image, "persistence"));
    assert.deepEqual(d.counts(), [0, 0, 1]);
  }
});
test("a changed neighbour stops writes, then recovery runs", async () => {
  const d = driver();
  const edit = d.selectKey;
  d.selectKey = async (i, v) => {
    await edit(i, v);
    d.current.bindings[1] = "Z";
  };
  await assert.rejects(
    checkFixture(d, rev, image, "persistence"),
    /readback mismatch/,
  );
  assert.deepEqual(d.counts(), [1, 0, 1]);
});
test("no lease means no operations, and unsuccessful recovery prevents success", async () => {
  const d = driver();
  await assert.rejects(
    checkFixture(
      { ...d, verifyLeaseAndBackup: async () => false },
      rev,
      image,
      "focused",
    ),
    /lease/,
  );
  assert.deepEqual(d.counts(), [0, 0, 0]);
  await assert.rejects(
    checkFixture(
      { ...d, restoreAndVerify: async () => false },
      rev,
      image,
      "focused",
    ),
    /restoration/,
  );
});
test("persistence waits out the debounce before each reboot and checks restored bindings", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const d = driver(),
    result = checkFixture(d, rev, image, "persistence");
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  await flush();
  t.mock.timers.tick(11999);
  await flush();
  assert.equal(d.counts()[1], 0);
  t.mock.timers.tick(1);
  await flush();
  assert.equal(d.counts()[1], 1);
  t.mock.timers.tick(12000);
  await result;
  assert.deepEqual(d.counts(), [2, 2, 1]);
  assert.deepEqual(d.current, sample());
});

test("a UI reload without physical re-enumeration cannot pass persistence", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const d = driver();
  d.rebootAndReconnect = async () => false;
  const result = assert.rejects(
    checkFixture(d, rev, image, "persistence"),
    /reboot/,
  );
  await new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.tick(12000);
  await result;
  assert.deepEqual(d.counts(), [1, 0, 1]);
});

test("a rejected save prevents reboot", async () => {
  const d = driver();
  d.saveAndObserveSaved = async () => false;
  await assert.rejects(
    checkFixture(d, rev, image, "persistence"),
    /not confirmed/,
  );
  assert.deepEqual(d.counts(), [1, 0, 1]);
});

test("reverting to the boot default is a failed readback", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const d = driver();
  const reboot = d.rebootAndReconnect;
  d.rebootAndReconnect = async () => {
    d.current.bindings[0] = "A";
    return reboot();
  };
  const result = assert.rejects(
    checkFixture(d, rev, image, "persistence"),
    /readback mismatch/,
  );
  await new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.tick(12000);
  await result;
  assert.deepEqual(d.counts(), [1, 1, 1]);
});
