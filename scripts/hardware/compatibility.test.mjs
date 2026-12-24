import { test } from "node:test";
import assert from "node:assert/strict";
import { models, recordRun, table, nextModel } from "./compatibility.mjs";
const row = (day, result) => ({
  at: new Date(Date.UTC(2026, 1, day)).toISOString(),
  result,
  fw: "1".repeat(40),
  sha: "2".repeat(40),
});
test("one keyboard per cycle, including when firmware cannot start", () => {
  const history = {};
  for (const [i, name] of models.entries()) {
    assert.equal(nextModel(history), name);
    recordRun(history, name, row(i + 1, "blocked"));
  }
  assert.equal(nextModel(history), models[0]);
  assert.throws(() => recordRun(history, "unknown", row(5, "success")));
});
test("keep the last passing revision across failures and late reports", () => {
  const history = {};
  for (const record of [
    row(2, "success"),
    row(4, "failure"),
    row(1, "success"),
    row(3, "blocked"),
  ])
    recordRun(history, "corne", record);
  assert.deepEqual(history.corne, {
    last: row(4, "failure"),
    passed: row(2, "success"),
  });
  assert.match(table(history), /corne .*02-04 · failure.*02-02 · success/);
});
