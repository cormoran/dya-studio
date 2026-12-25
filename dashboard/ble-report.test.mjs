import test from "node:test";
import assert from "node:assert/strict";
import { benchReports, runsFor } from "./build.mjs";
import { parseReport, summary } from "./ble-report.mjs";
const sha = "a".repeat(40);
const title = (fields) =>
  "BLE.v1 " + sha + " 2026-12-25T07:42:23Z b7da330 " + fields;
const run = {
  head_repository: { full_name: "cormoran/dya-studio" },
  path: ".github/workflows/ble-report.yml",
  head_sha: "b".repeat(40),
  head_branch: "main",
  actor: { login: "cormoran" },
  event: "workflow_dispatch",
  id: 1,
  run_attempt: 1,
  updated_at: "2026-12-25T11:00:00Z",
  conclusion: "success",
  display_title: title("notify interrupted true"),
};
test("report records the tested revision, real outcome and independent cleanup", () => {
  const [r] = benchReports([run]);
  assert.equal(r.sha, sha);
  assert.equal(r.localUser, undefined);
  assert.equal(r.state, "interrupted");
  assert.equal(r.at, "2026-12-25T07:42:23Z");
  assert.match(summary(r), /通知開始 \| 確認済み/);
  assert.match(summary(r), /SESSION-003 .*未確認/);
  assert.match(summary(r), /排他解除 .*確認済み/);
  assert.match(
    summary(parseReport(title("all success true"))),
    /期待順に照合 .*確認済み/,
  );
  assert.match(
    summary(parseReport(title("none failure false"))),
    /排他解除 .*未確認/,
  );
});
test("reject incomplete success, untrusted delivery and unexpected public metadata", () => {
  for (const patch of [
    { actor: { login: "other" } },
    { event: "push" },
    { head_branch: "feature" },
    { run_attempt: 2 },
    { conclusion: "failure" },
    { conclusion: "skipped" },
    { updated_at: "2026-12-24T10:00:00Z" },
    { display_title: title("all success false") },
    { display_title: title("base success true") },
    { display_title: title("unknown failure true") },
    { display_title: title("all success true private") },
    { display_title: run.display_title.replace("12-25", "02-30") },
  ])
    assert.deepEqual(benchReports([{ ...run, ...patch }]), []);
});
test("a skipped rerun preserves only a verified original publication", () => {
  function read(original) {
    return benchReports(
      runsFor("ble", (path) => {
        if (path === "actions/runs/1/attempts/1") return original;
        return {
          workflow_runs: [{ ...run, run_attempt: 2, conclusion: "skipped" }],
        };
      }),
    );
  }
  assert.deepEqual(read(run), benchReports([run]));
  assert.deepEqual(read({ ...run, conclusion: "failure" }), []);
  assert.deepEqual(read({ ...run, id: 2 }), []);
});
test("public checklist mirrors Actions even when readback stopped before restoration", () => {
  for (const [fields, total] of [
    ["none interrupted false", 0],
    ["notify interrupted true", 4],
    ["all success true", 8],
  ]) {
    const report = parseReport(title(fields));
    assert.equal(report.steps.length, 8);
    assert.equal(report.steps.filter((step) => step.verified).length, total);
    assert.match(report.firmware, /^b7da330[a-f0-9]{33}$/);
    for (const step of report.steps)
      assert(
        summary(report).includes(
          step.label + " | " + (step.verified ? "確認済み" : "未確認"),
        ),
      );
  }
});

test("BLE persistence requires both fresh readbacks and independent cleanup", () => {
  const parse = (profile, fields) =>
    parseReport(title(fields).replace("BLE.v1", "BLE.v2 " + profile));
  const complete = parse("persistence", "roundtrip success true");
  assert.equal(complete.scope, "保存・再起動");
  assert.equal(complete.steps.length, 16);
  assert(complete.steps.every((s) => s.verified));
  assert.match(summary(complete), /初期86位置と完全一致/);
  const partial = parse("persistence", "persisted interrupted true");
  assert.equal(partial.steps.filter((s) => s.verified).length, 12);
  assert.match(summary(partial), /初期86位置と完全一致.*未確認/);
  for (const stage of [
    "all",
    "saved",
    "rebooted",
    "persisted",
    "resaved",
    "restarted",
  ]) {
    assert.equal(parse("persistence", stage + " success true"), null);
  }
  assert.equal(parse("persistence", "roundtrip success false"), null);
  assert.equal(parse("read", "roundtrip success true"), null);
  assert.equal(parse("invalid", "all success true"), null);
  assert.equal(parseReport(title("roundtrip success true")), null);
  assert.deepEqual(
    parse("read", "all success true"),
    parseReport(title("all success true")),
  );
});

test("BLE reports link the exact approved fixture and preserve legacy attribution", () => {
  const legacy = title("all success true");
  const current = legacy
    .replace("BLE.v1", "BLE.v2 read")
    .replace("b7da330", "56f0f28");
  const revision = "56f0f28eb6e34415c59df8da82c7146ce5a4bfb0";
  assert.equal(parseReport(current).firmware, revision);
  assert(summary(parseReport(current)).includes("/commit/" + revision));
  assert(!summary(parseReport(current)).includes("b7da330"));
  assert.equal(parseReport(legacy.replace("b7da330", "56f0f28")), null);
  assert.equal(parseReport(current.replace("56f0f28", "aaaaaaa")), null);
  assert.equal(parseReport(current.replace("56f0f28", "constructor")), null);
  assert.equal(
    parseReport(legacy).firmware,
    "b7da33006d193a56893911be66174e9d67848243",
  );
});

test("USB persistence keeps its own history, checkpoints and cleanup", () => {
  const usb = title("roundtrip success true")
    .replace("BLE.v1", "USB.v2 persistence")
    .replace("b7da330", "56f0f28");
  const [a, b] = benchReports([run, { ...run, id: 2, display_title: usb }]);
  assert.equal(a.key, "usb");
  assert.equal(b.key, "ble");
  assert.equal(a.steps.length, 13);
  assert(a.steps.every((s) => s.verified));
  assert.match(summary(a), /Web Serial/);
  assert.match(summary(a), /DYA2 Studio Test/);
  assert.doesNotMatch(summary(a), /BLE|ペアリング|Bluetooth/);
  assert.equal(
    parseReport(
      usb.replace("roundtrip success", "rebooted interrupted"),
    ).steps.filter((s) => s.verified).length,
    8,
  );
  for (const invalid of [
    usb.replace("56f0f28", "b7da330"),
    usb.replace("USB.v2", "USB.v1"),
    usb.replace("roundtrip success", "pair interrupted"),
    usb.replace("roundtrip", "persisted"),
    usb.replace("true", "false"),
    usb.replace("persistence", "read"),
  ])
    assert.equal(parseReport(invalid), null);
});
