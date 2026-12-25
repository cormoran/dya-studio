import test from "node:test";
import assert from "node:assert/strict";
import { bleReports, runsFor } from "./build.mjs";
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
  const [r] = bleReports([run]);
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
    assert.deepEqual(bleReports([{ ...run, ...patch }]), []);
});
test("a skipped rerun preserves only a verified original publication", () => {
  function read(original) {
    return bleReports(
      runsFor("ble", (path) => {
        if (path === "actions/runs/1/attempts/1") return original;
        return {
          workflow_runs: [{ ...run, run_attempt: 2, conclusion: "skipped" }],
        };
      }),
    );
  }
  assert.deepEqual(read(run), bleReports([run]));
  assert.deepEqual(read({ ...run, conclusion: "failure" }), []);
  assert.deepEqual(read({ ...run, id: 2 }), []);
});
