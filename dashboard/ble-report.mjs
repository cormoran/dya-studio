import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const fixtures = new Map([
  ["b7da330", "b7da33006d193a56893911be66174e9d67848243"],
  ["56f0f28", "56f0f28eb6e34415c59df8da82c7146ce5a4bfb0"],
]);
const readChecks = {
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

const usbChecks = {
  none: readChecks.none,
  chooser: "SESSION-001 · Web Serial で対象1台を選択",
  info: "実 RPC から機器名 DYA2 Studio Test を取得",
  header: "SESSION-003 · ヘッダーに USB と機器名を表示",
  base: readChecks.base,
  all: readChecks.all,
};
const persistenceChecks = (transport) => ({
  edited: "KM-002 · Base 位置0だけを A → F に変更し未保存状態を確認",
  saved: "KM-007 · Save 成功後に F と未保存変更なしを確認",
  rebooted: "保存後12秒以上待機し、実機をリセット",
  persisted:
    "新規 " + transport + " 接続で F / B / C と全86位置、未保存変更なしを確認",
  reverted: "位置0を F → A に戻し未保存状態を確認",
  resaved: "再度 Save し、A と未保存変更なしを確認",
  restarted: "再保存後12秒以上待機し、実機を再度リセット",
  roundtrip:
    "新規 " + transport + " 接続で初期86位置と完全一致、未保存変更なしを確認",
});

export function parseReport(title) {
  if (typeof title !== "string") return null;
  const fields = title.split(" ");
  const version = fields.shift();
  const usb = version === "USB.v2";
  const transport = usb ? "USB" : "BLE";
  const profile =
    version === "BLE.v1"
      ? "read"
      : usb || version === "BLE.v2"
        ? fields.shift()
        : null;
  if (profile !== "read" && profile !== "persistence") return null;
  const [sha, at, fw, through, outcome, restored] = fields;
  const firmware = fixtures.get(fw);
  const initial = usb ? usbChecks : readChecks;
  const checks =
    profile === "read"
      ? initial
      : { ...initial, ...persistenceChecks(transport) };
  const keys = Object.keys(checks);
  const last = keys.indexOf(through);
  if (
    fields.length !== 6 ||
    !/^[a-f0-9]{40}$/.test(sha) ||
    !firmware ||
    (usb && fw !== "56f0f28") ||
    (version === "BLE.v1" && fw !== "b7da330") ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(at) ||
    !Number.isFinite(Date.parse(at)) ||
    new Date(at).toISOString() !== at.replace("Z", ".000Z") ||
    !Object.hasOwn(checks, through) ||
    !["interrupted", "failure", "success"].includes(outcome) ||
    !["true", "false"].includes(restored) ||
    (outcome === "success" && (through !== keys.at(-1) || restored !== "true"))
  )
    return null;
  return {
    sha,
    at,
    through,
    key: transport.toLowerCase(),
    cleanup: usb
      ? "両機とホストの復元・排他解除"
      : "両機とホストの復元・試験用ペアリング削除・排他解除",
    scope: profile === "read" ? "読み取り" : "保存・再起動",
    checkpoint: checks[through],
    firmware,
    steps: keys.slice(1).map((key, i) => ({
      label: checks[key],
      verified: i < last,
    })),
    state: outcome,
    restored: restored === "true",
  };
}

export function summary(report) {
  return [
    "# DYA2 · " + report.key.toUpperCase() + " 実機レポート · " + report.scope,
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
    "- [" +
      (report.key === "usb" ? "DYA2 Studio Test " : "DYA2 BLE Test ") +
      report.firmware +
      "](https://github.com/cormoran/zmk-keyboard-dya2/commit/" +
      report.firmware +
      ")",
    "",
    "| 確認項目 | 結果 |",
    "| --- | --- |",
    ...report.steps.map(
      ({ label, verified }) =>
        "| " + label + " | " + (verified ? "確認済み" : "未確認") + " |",
    ),
    "| " +
      report.cleanup +
      " | " +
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
      inputs.transport + ".v2",
      inputs.profile,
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
