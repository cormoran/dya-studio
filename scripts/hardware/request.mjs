import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { authorize, label, signature } from "./protocol.mjs";
import {
  api,
  candidate,
  event,
  getPr,
  record,
  releaseProfile,
  repo,
  summary,
} from "./github.mjs";

const env = process.env;
assert.equal(env.GITHUB_REF, "refs/heads/main");
const dispatch = env.GITHUB_EVENT_NAME === "workflow_dispatch";
const ping = dispatch && event.inputs.profile === "ping";
const request_id = env.GITHUB_RUN_ID + "-" + env.GITHUB_RUN_ATTEMPT;
let payload = { kind: "dya-hardware-ping", request_id };
let pr, description;
if (ping) {
  assert.equal(event.sender.id, event.repository.owner.id);
} else {
  pr = getPr();
  let profile = authorize(pr, event, env.GITHUB_EVENT_NAME);
  const release = profile === "release";
  if (release) {
    const { base } = candidate(pr);
    assert.equal(
      api("commits/main").sha,
      base,
      "Release must be prepared on current main",
    );
    profile = releaseProfile(base);
  }
  payload = {
    kind: "dya-hardware-test",
    request_id,
    repository: repo,
    repository_id: event.repository.id,
    pr: pr.number,
    sha: pr.head.sha,
    profile,
    release,
    external:
      pr.head.repo?.id !== event.repository.id ||
      (!release && pr.user.id !== event.repository.owner.id),
  };
  description = `PR#${pr.number} ${request_id} ${profile}`;
  record(pr, "pending", description);
}
try {
  if (!dispatch && event.action === "labeled")
    api(`issues/${pr.number}/labels/${label}`, null, "DELETE");
  const url = new URL(env.HOOK_URL);
  assert(url.protocol === "https:" && !url.username && !url.password);
  const body = JSON.stringify(payload);
  const headers = signature(body, env.HOOK_SECRET);
  if (pr) {
    const reviewed = getPr();
    assert(
      reviewed.state === "open" && reviewed.head.sha === pr.head.sha,
      "PR changed after review",
    );
  }
  const res = await fetch(url, {
    method: "POST",
    redirect: "error",
    headers,
    body,
    signal: AbortSignal.timeout(15000),
  });
  assert(res.ok);
  writeFileSync(
    join(env.RUNNER_TEMP, "hardware-receipt.json"),
    JSON.stringify(
      ping
        ? { kind: "ping" }
        : { kind: "test", pr: pr.number, sha: pr.head.sha },
    ),
  );
  summary(
    `Delivered ${request_id}. Receipt alone does not establish a test pass.`,
  );
} catch {
  if (pr) record(pr, "error", description + " delivery failed");
  throw Error(
    "Hardware request failed. Inspect the protected environment and receiver.",
  );
}
