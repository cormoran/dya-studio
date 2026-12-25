import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const firmware = "b7da33006d193a56893911be66174e9d67848243";
const checks = {
  none: "未到達",
  chooser: "SESSION-001 · Web Bluetooth で対象1台を選択",
  pair: "ペアリング成立",
  encrypted: "同じ接続で暗号化を確認",
  notify: "Studio GATT の通知開始",
  info: "実 RPC から機器名 DYA2 BLE Test を取得",
  header: "SESSION-003 · ヘッダーに Bluetooth と機器名を表示",
  base: "Base 86件の読み取りと先頭 A / B / C を確認",
  all: "Base 86件すべてを期待順に照合",
};

export function parseReport(title) {
  if (typeof title !== "string") return null;
  const fields = title.split(" ");
  const [version, sha, at, fw, through, outcome, restored] = fields;
  if (
    fields.length !== 7 ||
    version !== "BLE.v1" ||
    !/^[a-f0-9]{40}$/.test(sha) ||
    fw !== firmware.slice(0, 7) ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(at) ||
    !Number.isFinite(Date.parse(at)) ||
    new Date(at).toISOString() !== at.replace("Z", ".000Z") ||
    !Object.hasOwn(checks, through) ||
    !["interrupted", "failure", "success"].includes(outcome) ||
    !["true", "false"].includes(restored) ||
    (outcome === "success" && (through !== "all" || restored !== "true"))
  )
    return null;
  return {
    sha,
    at,
    through,
    checkpoint: checks[through],
    firmware,
    steps: Object.keys(checks)
      .slice(1)
      .map((key, i) => ({
        label: checks[key],
        verified: i < Object.keys(checks).indexOf(through),
      })),
    state: outcome,
    restored: restored === "true",
  };
}

export function summary(report) {
  return [
    "# DYA2 · BLE 実機レポート",
    "",
    "ローカル実機での観測をオーナーが登録した記録です。掲載ジョブは実機試験を再実行しません。",
    "",
    "- 判定 **" +
      { success: "成功", failure: "失敗", interrupted: "中断" }[report.state] +
      "**",
    "- 試験終了 " + report.at,
    "- [Studio " +
      report.sha +
      "](https://github.com/cormoran/dya-studio/commit/" +
      report.sha +
      ")",
    "- [DYA2 BLE Test " +
      firmware +
      "](https://github.com/cormoran/zmk-keyboard-dya2/commit/" +
      firmware +
      ")",
    "",
    "| 確認項目 | 結果 |",
    "| --- | --- |",
    ...report.steps.map(
      ({ label, verified }) =>
        "| " + label + " | " + (verified ? "確認済み" : "未確認") + " |",
    ),
    "| 両機とホストの復元・試験用ペアリング削除・排他解除 | " +
      (report.restored ? "確認済み" : "未確認") +
      " |",
    "",
  ].join("\n");
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const { inputs } = JSON.parse(
    readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"),
  );
  const report = parseReport(
    [
      "BLE.v1",
      inputs.studio,
      inputs.finished,
      inputs.firmware,
      inputs.through,
      inputs.outcome,
      inputs.restored,
    ].join(" "),
  );
  assert(report && Date.parse(report.at) <= Date.now(), "Invalid bench report");
  const commits = execFileSync(
    "git",
    ["log", "--first-parent", "--format=%H %ct", process.env.GITHUB_SHA],
    { encoding: "utf8" },
  ).split("\n");
  assert(
    commits.some(
      (line) =>
        line.startsWith(report.sha + " ") &&
        Number(line.slice(41)) * 1000 <= Date.parse(report.at),
    ),
    "Expected a tested main commit",
  );
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary(report));
}
