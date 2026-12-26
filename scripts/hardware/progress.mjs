import assert from "node:assert/strict";
import {
  actionsBot,
  readHardwareStatus,
  releaseRun,
  shaPattern,
  validatePending,
} from "./protocol.mjs";

export const milestones = new Map(
  Object.entries({
    accepted: "受付完了",
    preparing: "FW・Web・試験環境を準備中",
    prepared: "試験準備完了",
    usb: "USB を検証中",
    usb_done: "USB の保存・再起動後の読み戻しを確認",
    ble: "BLE を検証中",
    ble_done: "BLE の保存・再起動後の再接続と読み戻しを確認",
    split: "分割接続を検証中",
    split_done: "分割の設定同期・保存・再起動後の読み戻しを確認",
    restoring: "試験機を復元中",
    restored: "復元確認・排他解放済み",
    blocked: "作業を一時停止中",
    retrying: "再試行を準備中",
    reporting: "検証記録を確認中・結果報告待ち",
  }),
);
const labels = new Map([
  ...milestones,
  ["pending", "実機テスト依頼済み"],
  ["error", "未完了・エラー"],
  ["delivery", "依頼の送信に失敗"],
  ["success", "実機テスト合格"],
  ["failure", "実機テスト不合格"],
]);
const marker = "<!-- dya-release-hardware-progress:v1 -->";
// The order is the release checklist. Missing reports never imply completion.
const tasks = [
  ["依頼・受付", "pending", "accepted"],
  ["FW・Web・試験環境の準備", "preparing", "prepared"],
  ["USB 保存・再起動・読み戻し", "usb", "usb_done"],
  ["BLE 保存・再接続・読み戻し", "ble", "ble_done"],
  ["分割同期・保存・再起動", "split", "split_done"],
  ["復元・排他解放", "restoring", "restored"],
  ["結果報告", "reporting", "success", "failure", "error", "delivery"],
];
const date = (value) =>
  value == null
    ? "—"
    : new Date(value + 9 * 3600_000)
        .toISOString()
        .slice(5, 19)
        .replace("T", " ")
        .replace("-", "/");

function taskTable(rows) {
  const attempts = tasks.map(() => []);
  let active;
  let furthest = -1;
  for (const [, time, code] of rows) {
    if (code === "blocked" || code === "retrying") {
      if (active) Object.assign(active, { state: "中断", end: time });
      active = undefined;
      continue;
    }
    const index = tasks.findIndex(([, ...events]) => events.includes(code));
    furthest = Math.max(furthest, index);
    const list = attempts[index];
    const start = tasks[index][1] === code;
    const terminal = index === tasks.length - 1 && !start;
    if (active && (start || terminal || active.index < index)) {
      if (start || active !== list.at(-1))
        active.state = terminal ? "未完了" : "終了未報告";
      active = undefined;
    }
    if (start) {
      active = { index, state: "▶ **実行中**", start: time };
      list.push(active);
      continue;
    }
    let entry = list.at(-1);
    if (!entry || entry.end != null) {
      entry = {};
      list.push(entry);
    }
    entry.state = terminal && code !== "success" ? labels.get(code) : "完了";
    entry.end = time;
    if (active === entry) active = undefined;
  }
  return tasks.flatMap(([name], index) => {
    const list = attempts[index];
    if (!list.length)
      return [
        `| ${name} | ${index < furthest ? "未報告" : "未着手"} | — | — | — |`,
      ];
    return list.map(({ state, start, end }, n) => {
      const seconds = Math.floor((end - start) / 1000);
      const elapsed =
        seconds >= 0 ? `${Math.floor(seconds / 60)}分${seconds % 60}秒` : "—";
      const attempt = list.length > 1 ? `（${n + 1}回目）` : "";
      return `| ${name}${attempt} | ${state} | ${date(start)} | ${date(end)} | ${elapsed} |`;
    });
  });
}

export function progress({
  pr,
  status,
  comments,
  input,
  number,
  now = Date.now(),
}) {
  releaseRun(pr);
  assert(
    pr.state === "open" &&
      pr.base.ref === "main" &&
      shaPattern.test(pr.head.sha),
  );
  const delivery =
    status.state === "error" && status.description.endsWith(" delivery failed");
  const { request, profile } = readHardwareStatus(
    delivery
      ? {
          ...status,
          description: status.description.slice(0, -" delivery failed".length),
        }
      : status,
    pr,
    status.state,
    Infinity,
    now,
  );
  const stage = input ? input.milestone : delivery ? "delivery" : status.state;
  assert(labels.has(stage));
  if (input) {
    assert.equal(input.pr, String(pr.number));
    assert.equal(input.expected_sha, pr.head.sha);
    validatePending(status, pr, input.request, now);
    assert(milestones.has(stage));
    assert(Number.isSafeInteger(number) && number > 0);
  }
  const owned = comments.filter(
    (c) => c.user?.login === actionsBot && c.body?.startsWith(marker + "\n"),
  );
  assert(owned.length <= 1, "Multiple progress comments");
  const old = owned[0];
  const key = `${pr.head.sha} ${request}`;
  // Only reuse strictly parsed event codes and timestamps, never previous Markdown.
  const rows = [];
  if (old?.body.split("\n")[1] === `<!-- ${key} -->`) {
    for (const line of old.body.split("\n")) {
      const match = /^<!-- event (\d+) (\d{13}) ([a-z_]+) -->$/.exec(line);
      if (match && labels.has(match[3]) && Number.isSafeInteger(+match[1]))
        rows.push([+match[1], +match[2], match[3]]);
    }
  }
  if (!rows.length && status.state === "pending")
    rows.push([0, Date.parse(status.created_at), "pending"]);
  else if (rows.length && !input && status.state === "pending") return;
  const previous = rows.at(-1);
  if (input && previous?.[0] >= number) return;
  let time = input ? now : Date.parse(status.created_at);
  if (input?.observed_at) {
    time = Date.parse(input.observed_at);
    assert(
      Number.isFinite(time) &&
        new Date(time).toISOString() === input.observed_at &&
        time >= Date.parse(status.created_at) &&
        time <= now &&
        time >= previous[1],
      "Invalid milestone time",
    );
  }
  if (previous?.[2] !== stage) rows.push([input ? number : 0, time, stage]);
  // Bound retries and preserve the original request time.
  if (rows.length > 256) rows.splice(1, rows.length - 256);
  const last = rows.at(-1);
  const body = [
    marker,
    `<!-- ${key} -->`,
    "## リリース実機テスト",
    `**${labels.get(last[2])}** · 最終更新 ${date(last[1])} JST`,
    "",
    `対象 \`${pr.head.sha}\` · [依頼 ${request}](https://github.com/cormoran/dya-studio/actions/runs/${request.split("-")[0]}/attempts/${request.split("-")[1]}) · \`${profile}\``,
    "",
    "| タスク | 状態 | 開始 (JST) | 終了 (JST) | 所要時間 |",
    "| --- | --- | --- | --- | --- |",
    ...taskTable(rows),
    "",
    "<details><summary>直近の進捗履歴（JST）</summary>",
    "",
    ...rows
      .slice(-32)
      .map(([, time, code]) => `- ${date(time)}　${labels.get(code)}`),
    "",
    "</details>",
    "",
    "合否は対象コミットの `dya/hardware` で確認してください。未報告の項目は未確認です。",
    "",
    ...rows.map((row) => `<!-- event ${row.join(" ")} -->`),
  ].join("\n");
  if (body === old?.body) return;
  if (old) assert(Number.isSafeInteger(old.id) && old.id > 0);
  return old
    ? [`issues/comments/${old.id}`, { body }, "PATCH"]
    : [`issues/${pr.number}/comments`, { body }, "POST"];
}
