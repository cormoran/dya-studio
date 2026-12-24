import {
  readFileSync,
  writeFileSync,
  appendFileSync,
  existsSync,
} from "node:fs";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { shaPattern } from "./protocol.mjs";

export const models = ["corne", "lily58", "sofle", "cradio"];
function valid(record) {
  return (
    record &&
    shaPattern.test(record.sha) &&
    shaPattern.test(record.fw) &&
    new Date(record.at).toISOString() === record.at &&
    ["success", "failure", "blocked"].includes(record.result)
  );
}
export function nextModel(history) {
  return [...models].sort((a, b) =>
    (history[a]?.last?.at ?? "").localeCompare(history[b]?.last?.at ?? ""),
  )[0];
}
export function recordRun(history, model, row) {
  assert(models.includes(model) && valid(row));
  const current = (history[model] ??= {});
  if (!current.last || row.at > current.last.at) current.last = row;
  if (
    row.result === "success" &&
    (!current.passed || row.at > current.passed.at)
  )
    current.passed = row;
}
export function table(history) {
  const fmt = (row) =>
    row
      ? `${row.at.slice(0, 10)} · ${row.result} · ${row.sha.slice(0, 8)} / ${row.fw.slice(0, 8)}`
      : "—";
  return (
    [
      "### Renode · nice!nano / central only (UTC)",
      "| Shield | Last attempt · Studio / FW | Last success · Studio / FW |",
      "|---|---|---|",
      ...models.map(
        (model) =>
          `| ${model} | ${fmt(history[model]?.last)} | ${fmt(history[model]?.passed)} |`,
      ),
    ].join("\n") + "\n"
  );
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const env = process.env;
  const file = "compatibility-history.json";
  const history = {};
  if (existsSync(file)) {
    const prev = JSON.parse(readFileSync(file, "utf8"));
    for (const model of models)
      for (const key of ["last", "passed"]) {
        const row = prev[model]?.[key];
        if (row) recordRun(history, model, row);
      }
  }
  if (process.argv[2] === "select") {
    const model =
      env.MODEL && env.MODEL !== "auto" ? env.MODEL : nextModel(history);
    assert(models.includes(model));
    appendFileSync(env.GITHUB_OUTPUT, "model=" + model + "\n");
  } else {
    assert(["success", "failure", "blocked"].includes(env.RESULT));
    recordRun(history, env.MODEL, {
      at: new Date().toISOString(),
      sha: env.GITHUB_SHA,
      fw: env.FW_SHA,
      result: env.RESULT,
    });
    appendFileSync(env.GITHUB_STEP_SUMMARY, table(history));
  }
  writeFileSync(file, JSON.stringify(history, null, 2));
}
