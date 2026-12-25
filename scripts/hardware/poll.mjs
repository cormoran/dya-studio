import assert from "node:assert/strict";
import { api, approvalFor, list, summary } from "./github.mjs";
import { label } from "./protocol.mjs";

assert.equal(process.env.GITHUB_REF, "refs/heads/main");
assert(
  ["schedule", "workflow_dispatch"].includes(process.env.GITHUB_EVENT_NAME),
);
const preview =
  process.env.GITHUB_EVENT_NAME === "workflow_dispatch" &&
  process.env.PREVIEW !== "false";
const issues = list(`issues?state=open&labels=${label}&per_page=100`).flat();
let count = 0;
for (const issue of issues) {
  if (!issue.pull_request) continue;
  const pr = api("pulls/" + issue.number);
  const approval = approvalFor(pr);
  if (!approval) {
    summary(
      `PR #${issue.number} has no current owner label approval. Review the head and reapply the label or dispatch manually.`,
    );
    continue;
  }
  const inputs = {
    pr: String(pr.number),
    expected_sha: pr.head.sha,
    profile: "focused",
    label_event: approval,
  };
  if (!preview)
    api("actions/workflows/hardware-test.yml/dispatches", {
      ref: "main",
      inputs,
    });
  summary(
    `PR #${pr.number} · ${pr.head.sha} · ${preview ? "preview" : "dispatched"}`,
  );
  count++;
}
summary(`Eligible requests: ${count}`);
