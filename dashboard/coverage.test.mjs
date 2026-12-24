import test from "node:test";
import assert from "node:assert/strict";
import { buildCoverage, inventory, mapEvidence } from "./coverage.mjs";

const spec = inventory(
  "docs/spec/pages/example.md",
  [
    "# サンプル",
    "| TEST-R01 | 機能要求 | 要求 |",
    "| TEST-001 | 接続 → 操作 | 観測 |",
    "- TEST-001: 追加の前提。",
    "TEST-002: 再試行。",
    "- TEST-I01: 対象を維持。",
    "## 検証の表示（TEST-003）",
    "### F1: 一例（NON-007）",
    "TEST-004〜TEST-006 は旧画面の契約として廃止。",
    "| TEST-R02 | 廃止: 以前の機能要求 | 根拠 |",
    "この操作は NON-001 を参照。",
  ].join("\n"),
);
const specSha = "a".repeat(40),
  demoSha = "b".repeat(40);
const step = (title, failed = false) => ({ title, failed, ms: 0 });

test("indexes definitions, continuations and retired ranges with exact source lines", () => {
  assert.deepEqual(
    spec.items.map((i) => i.id),
    [
      "TEST-R01",
      "TEST-001",
      "TEST-002",
      "TEST-I01",
      "TEST-003",
      "TEST-004",
      "TEST-005",
      "TEST-006",
      "TEST-R02",
    ],
  );
  assert.deepEqual(spec.items[1].lines, [3, 4]);
  assert.equal(spec.items[4].label, "検証の表示");
  assert(spec.items.slice(5).every((i) => i.retired));
});
test("links only explicit IDs, keeps mixed attempts, and never derives pass from trial outcome", () => {
  const demo = {
    run: { sha: demoSha },
    entries: [
      {
        outcome: "failed",
        steps: [step("TEST-001 · 操作"), step("TEST-002 · 再試行", true)],
      },
      {
        outcome: "passed",
        steps: [
          step("TEST-002 · 再試行"),
          step("引用 TEST-003 · 操作"),
          step("TEST-0010 · 部分一致"),
          step("TEST-I01-extra · 接尾辞"),
        ],
      },
      { outcome: "skipped", steps: [step("TEST-003 · 未実行")] },
    ],
  };
  const r = mapEvidence([spec], specSha, demo);
  assert.equal(r.evidenceSha, demoSha);
  assert.notEqual(r.specSha, r.evidenceSha);
  const row = (id) => r.modules[0].items.find((i) => i.id === id);
  assert.equal(row("TEST-001").state, "observed");
  assert.equal(row("TEST-001").observed, 1);
  assert.equal(row("TEST-002").state, "failed");
  assert.equal(row("TEST-002").observed, 1);
  assert.equal(row("TEST-002").failed, 1);
  assert.equal(row("TEST-003").state, "unobserved");
  assert.equal(row("TEST-I01").state, "unobserved");
});
test("loads the committed spec inventory even with no evidence", () => {
  const r = buildCoverage(null);
  assert.equal(r.evidenceSha, null);
  const rows = r.modules.flatMap((m) => m.items);
  assert.equal(rows.length, new Set(rows.map((i) => i.id)).size);
  assert(rows.every((i) => i.state === (i.retired ? "retired" : "unobserved")));
  assert(rows.some((i) => i.id === "SESSION-015"));
  assert(rows.some((i) => i.id === "IE-007" && i.retired));
  assert(rows.some((i) => i.id === "SESSION-I01"));
});
