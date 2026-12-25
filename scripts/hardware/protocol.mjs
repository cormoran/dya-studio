import { createHmac, randomUUID } from "node:crypto";
import assert from "node:assert/strict";

export const app = "dya-studio-release[bot]";
export const label = "hardware-test";
export const context = "dya/hardware";
export const actionsBot = "github-actions[bot]";
export const releaseChecks = {
  "test.yml": ["build"],
  "renode-webserial-e2e.yml": [
    "e2e (official-unlocked)",
    "e2e (dya2-unlocked)",
    "e2e (dya2-nonsplit-unlocked)",
  ],
  "demo-verification.yml": ["demo"],
};
const requestPattern = /^[1-9]\d*-[1-9]\d*$/;
export const shaPattern = /^[a-f0-9]{40}$/;
const releaseRef = /^release\/run-([1-9]\d*)$/;

export function releaseRun(pr) {
  const match = releaseRef.exec(pr.head.ref);
  assert(
    match && pr.user.login === app && pr.head.repo?.id === pr.base.repo.id,
    "Expected the release application and its same-repository branch",
  );
  assert(/^chore\(release\): \d{4}\.\d{2}\.\d{2}\.\d+$/.test(pr.title));
  return match[1];
}

export function checkCandidate(pr, run, commit) {
  assert.equal(String(run.id), releaseRun(pr));
  checkReleaseSource(pr, run, commit);
}

export function checkPreparation(run, jobs, history) {
  assert(Number.isSafeInteger(run.run_attempt) && run.run_attempt > 0);
  assert(
    jobs.some(
      (job) =>
        job.name === "prepare-release" &&
        job.run_id === run.id &&
        job.run_attempt === run.run_attempt &&
        job.head_sha === run.head_sha &&
        job.conclusion === "success",
    ),
    "Missing successful release preparation",
  );
  assert(history.includes(run.head_sha), "Release base left main history");
}

export function checkReleaseSource(pr, run, commit) {
  const repo = pr.base.repo;
  assert.equal(pr.base.ref, "main");
  assert.equal(pr.head.repo.id, repo.id);
  assert.equal(run.repository.id, repo.id);
  assert.equal(run.head_repository.id, repo.id);
  assert.equal(run.actor?.id, repo.owner.id);
  assert.equal(run.triggering_actor?.id, repo.owner.id);
  assert.equal(pr.head.ref, "release/run-" + run.id);
  assert.equal(run.event, "workflow_dispatch");
  assert.equal(run.path, ".github/workflows/release.yml");
  assert.equal(run.head_branch, "main");
  assert(shaPattern.test(run.head_sha));
  assert.equal(commit.sha, pr.head.sha);
  assert.deepEqual(
    commit.parents.map((p) => p.sha),
    [run.head_sha],
  );
  assert.equal(commit.commit.message.trim(), pr.title);
  assert.deepEqual(
    commit.files.map((f) => [f.filename, f.status]),
    [["src/i18n/releaseNotes.json", "modified"]],
  );
}

// GitHub issue label events have no commit SHA. Reject stale labels, later
// PR changes and heads without a matching GitHub-recorded PR run before
// the label. Never use author-controlled commit or artifact timestamps.
export function labelApproval(pr, events, runs, now = Date.now()) {
  const last = events
    .filter(
      (e) =>
        ["labeled", "unlabeled"].includes(e.event) && e.label?.name === label,
    )
    .at(-1);
  const at = Date.parse(last?.created_at);
  if (
    !last ||
    last.event !== "labeled" ||
    !Number.isSafeInteger(last.id) ||
    last.actor?.id !== pr.base.repo.owner.id ||
    !(at <= now && now - at < 8 * 3600000 && Date.parse(pr.updated_at) <= at) ||
    pr.state !== "open" ||
    pr.base.ref !== "main" ||
    !pr.labels.some((item) => item.name === label) ||
    !pr.head.repo ||
    !shaPattern.test(pr.head.sha) ||
    pr.user.login === app ||
    releaseRef.test(pr.head.ref)
  )
    return null;
  const latest = runs.find(
    (run) =>
      run.event === "pull_request" &&
      run.path === ".github/workflows/test.yml" &&
      run.head_repository?.id === pr.head.repo.id &&
      run.head_branch === pr.head.ref &&
      Date.parse(run.created_at) >= Date.parse(pr.created_at),
  );
  if (latest?.head_sha !== pr.head.sha || !(Date.parse(latest.created_at) < at))
    return null;
  return String(last.id);
}

export function authorize(pr, event, kind, approval = null) {
  const { repository, sender, inputs } = event;
  assert.equal(kind, "workflow_dispatch");
  assert.equal(pr.base.repo.id, repository.id);
  assert.equal(pr.base.ref, "main");
  assert.equal(pr.state, "open");
  assert(pr.head.repo && shaPattern.test(pr.head.sha));
  const bot = sender.login === actionsBot;
  if (!bot) {
    assert.equal(sender.id, repository.owner.id, "Owner dispatch required");
    assert(!inputs.label_event && !inputs.release_run);
  }
  if (bot || inputs.expected_sha)
    assert.equal(pr.head.sha, inputs.expected_sha, "PR changed since review");
  if (pr.user.login === app || releaseRef.test(pr.head.ref)) {
    const id = releaseRun(pr);
    assert(!pr.draft && !inputs.label_event);
    if (bot) assert.equal(inputs.release_run, id);
    return "release";
  }
  if (bot) {
    assert(!inputs.release_run && approval && inputs.label_event === approval);
    assert.equal(inputs.profile, "focused");
  }
  assert(["focused", "full"].includes(inputs.profile));
  return inputs.profile;
}

export function risk(paths) {
  if (!paths.length) return "full";
  if (
    paths.every((p) =>
      /^(docs\/|src\/i18n\/translations\.ts$|README\.md$)/.test(p),
    )
  )
    return "quick";
  if (paths.every((p) => /^(docs\/|src\/(pages|components|i18n)\/)/.test(p)))
    return "standard";
  return "full";
}

export function signature(
  body,
  secret,
  id = "msg_" + randomUUID(),
  timestamp = Math.floor(Date.now() / 1000),
) {
  assert(
    /^whsec_[A-Za-z0-9+/]+={0,2}$/.test(secret),
    "Missing or invalid signing key",
  );
  const key = Buffer.from(secret.slice(6), "base64");
  assert(key.length >= 32, "Invalid signing key");
  const mac = createHmac("sha256", key)
    .update(`${id}.${timestamp}.${body}`)
    .digest("base64");
  return {
    "content-type": "application/json",
    "webhook-id": id,
    "webhook-timestamp": String(timestamp),
    "webhook-signature": "v1," + mac,
  };
}

export function latestHardwareStatus(statuses) {
  return statuses.find(
    (status) =>
      status.context === context && status.creator?.login === actionsBot,
  );
}

const login = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?$/;
export function localLogin(value) {
  const user = value.replace(/^@/, "");
  assert(
    login.test(user) && !user.includes("--"),
    "Expected a public GitHub login",
  );
  return user;
}

// Only recorded results may carry attribution. Never strip a suffix from a pending request.
export function resultLocation(description, state) {
  if (
    typeof description === "string" &&
    ["success", "failure", "error"].includes(state)
  ) {
    const [base, user, ...rest] = description.split(" local:@");
    if (!rest.length && user && login.test(user) && !user.includes("--"))
      return { description: base, localUser: user };
  }
  return { description };
}

export function readHardwareStatus(
  status,
  pr,
  state,
  maxAge,
  now = Date.now(),
) {
  assert(
    status?.context === context && status.creator?.login === actionsBot,
    "Missing trusted hardware status",
  );
  assert.equal(status.state, state, "Unexpected hardware status");
  const match = /^PR#([1-9]\d*) (\d+-\d+) (quick|standard|full|focused)$/.exec(
    resultLocation(status.description, state).description,
  );
  assert(
    match && match[1] === String(pr.number) && requestPattern.test(match[2]),
    "Status does not match this request",
  );
  const age = now - Date.parse(status.created_at);
  assert(age >= 0 && age < maxAge, "Hardware status expired or invalid");
  return { request: match[2], profile: match[3] };
}

export function validatePending(status, pr, request, now = Date.now()) {
  const pending = readHardwareStatus(status, pr, "pending", 8 * 3600_000, now);
  assert.equal(pending.request, request, "Stale request");
}

export function releaseRunPassed(run, jobs, pr, workflow, required) {
  return (
    run?.event === "pull_request" &&
    run.path === ".github/workflows/" + workflow &&
    run.head_sha === pr.head.sha &&
    run.head_branch === pr.head.ref &&
    run.head_repository?.id === pr.head.repo.id &&
    run.conclusion === "success" &&
    required.every((name) =>
      jobs.some((job) => job.name === name && job.conclusion === "success"),
    )
  );
}

export function expiredRequest(status, pr, now = Date.now()) {
  if (status?.state !== "pending") return false;
  try {
    readHardwareStatus(status, pr, "pending", Infinity, now);
  } catch {
    return false;
  }
  return now - Date.parse(status.created_at) >= 8 * 3600_000;
}
