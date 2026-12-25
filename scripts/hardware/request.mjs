import assert from "node:assert/strict";
import { requiredDeviceChecks } from "./release-checks.mjs";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { authorize, label, signature } from "./protocol.mjs";
import {
  api,
  approvalFor,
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
assert.equal(env.GITHUB_EVENT_NAME, "workflow_dispatch");
const ping = event.inputs.profile === "ping";
if (!ping && env.GITHUB_RUN_ATTEMPT !== "1")
  assert(event.inputs.expected_sha, "A rerun requires a pinned SHA");
const request_id = env.GITHUB_RUN_ID + "-" + env.GITHUB_RUN_ATTEMPT;
let payload = { kind: "dya-hardware-ping", request_id };
let pr, description;
if (ping) {
  assert.equal(event.sender.id, event.repository.owner.id);
} else {
  pr = getPr();
  const approval = event.inputs.label_event ? approvalFor(pr) : null;
  let profile = authorize(pr, event, env.GITHUB_EVENT_NAME, approval);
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
  if (approval) api(`issues/${pr.number}/labels/${label}`, null, "DELETE");
  record(pr, "pending", description);
}
try {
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
        : {
            kind: "test",
            pr: pr.number,
            sha: pr.head.sha,
            ...(event.inputs.label_event && {
              label_event: event.inputs.label_event,
            }),
            ...(event.inputs.release_run && {
              release_run: event.inputs.release_run,
            }),
          },
    ),
  );
  if (payload.release) {
    summary(
      [
        `Required hardware checks for ${payload.sha} (risk: ${payload.profile})`,
        ...Object.values(requiredDeviceChecks).map((check) => "- " + check),
        "- Verify restoration before reporting success",
        "",
        "Track additional sensor, HID and endurance testing separately.",
      ].join("\n"),
    );
  }
  summary(
    `Delivered ${request_id}. Receipt alone does not establish a test pass.`,
  );
} catch {
  if (pr) record(pr, "error", description + " delivery failed");
  throw Error(
    "Hardware request failed. Inspect the protected environment and receiver.",
  );
}
