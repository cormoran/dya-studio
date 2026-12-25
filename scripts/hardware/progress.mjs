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
const date = (value) =>
  new Date(value).toISOString().slice(0, 19).replace("T", " ");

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
  if (previous?.[2] !== stage)
    rows.push([
      input ? number : 0,
      input ? now : Date.parse(status.created_at),
      stage,
    ]);
  // Bound retries and preserve the original request time.
  if (rows.length > 64) rows.splice(1, rows.length - 64);
  const last = rows.at(-1);
  const body = [
    marker,
    `<!-- ${key} -->`,
    "## リリース実機テスト",
    `**${labels.get(last[2])}** · 最終更新 ${date(last[1])} UTC`,
    "",
    `対象 \`${pr.head.sha}\` · [依頼 ${request}](https://github.com/cormoran/dya-studio/actions/runs/${request.split("-")[0]}/attempts/${request.split("-")[1]}) · \`${profile}\``,
    "",
    "| 報告時刻 (UTC) | 進捗 |",
    "| --- | --- |",
    ...rows.map(([, time, code]) => `| ${date(time)} | ${labels.get(code)} |`),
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
