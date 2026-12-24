import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import {
  app,
  authorize,
  checkCandidate,
  expiredRequest,
  context,
  label,
  latestHardwareStatus,
  readHardwareStatus,
  releaseChecks,
  releaseRunPassed,
  risk,
  signature,
  validatePending,
} from "./protocol.mjs";

const repository = { id: 42, owner: { id: 10 } };
const sha = "1".repeat(40);
const pr = {
  number: 20,
  base: { ref: "main", repo: repository },
  head: { sha, repo: repository, ref: "feature" },
  labels: [{ name: label }],
  user: { id: 10 },
  state: "open",
};
const fork = {
  ...pr,
  head: { ...pr.head, repo: { id: 99 } },
  user: { id: 99 },
};
const dispatch = {
  repository,
  sender: repository.owner,
  inputs: { expected_sha: sha, profile: "focused" },
};
const labeled = {
  repository,
  sender: repository.owner,
  action: "labeled",
  label: { name: label },
  pull_request: fork,
};
const manual = "workflow_dispatch";
const target = "pull_request_target";
test("owner dispatch is restricted to the exact reviewed first-party revision", () => {
  assert.equal(authorize(pr, dispatch, manual), "focused");
  for (const other of [
    fork,
    { ...pr, state: "closed" },
    { ...pr, user: fork.user },
    { ...pr, head: { ...pr.head, sha: "2".repeat(40) } },
  ])
    assert.throws(() => authorize(other, dispatch, manual));
  assert.throws(() =>
    authorize(pr, { ...dispatch, sender: fork.user }, manual),
  );
});
test("only owner label events authorize a fork, without persisting across changes", () => {
  assert.equal(authorize(fork, labeled, target), "focused");
  for (const event of [
    { ...labeled, sender: fork.user },
    { ...labeled, action: "synchronize" },
    { ...labeled, label: { name: "other" } },
  ])
    assert.throws(() => authorize(fork, event, target));
  assert.throws(() => authorize({ ...fork, labels: [] }, labeled, target));
  assert.throws(() =>
    authorize(
      { ...fork, head: { ...fork.head, sha: "2".repeat(40) } },
      labeled,
      target,
    ),
  );
});
test("release requires app, provenance, correct base and exactly promoted notes", () => {
  const release = {
    ...pr,
    head: { ...pr.head, ref: "release/run-5" },
    title: "chore(release): 2026.12.25.0",
    user: { login: app },
  };
  const base = "a".repeat(40);
  const run = {
    id: 5,
    actor: repository.owner,
    triggering_actor: repository.owner,
    event: manual,
    head_branch: "main",
    path: ".github/workflows/release.yml",
    head_sha: base,
  };
  const commit = {
    sha,
    parents: [{ sha: base }],
    commit: { message: release.title },
    files: [{ filename: "src/i18n/releaseNotes.json", status: "modified" }],
  };
  const event = {
    ...labeled,
    action: "opened",
    pull_request: release,
    sender: release.user,
  };
  assert.equal(authorize(release, event, target), "release");
  checkCandidate(release, run, commit);
  for (const field of ["actor", "triggering_actor"])
    assert.throws(() =>
      checkCandidate(release, { ...run, [field]: fork.user }, commit),
    );
  assert.throws(() => authorize({ ...release, user: pr.user }, event, target));
  assert.throws(() =>
    checkCandidate(release, { ...run, path: "untrusted.yml" }, commit),
  );
  assert.throws(() =>
    checkCandidate(release, run, {
      ...commit,
      files: [...commit.files, { filename: "other" }],
    }),
  );
  assert.throws(() =>
    checkCandidate(release, run, { ...commit, parents: [{ sha: "changed" }] }),
  );
});
test("late, duplicate, superseded and untrusted results cannot settle a request", () => {
  const now = Date.now();
  const status = {
    context,
    state: "pending",
    creator: { login: "github-actions[bot]" },
    description: "PR#20 123-1 focused",
    created_at: new Date(now).toISOString(),
  };
  validatePending(status, pr, "123-1", now);
  const deadline = now + 8 * 3600000;
  assert(!expiredRequest(status, pr, deadline - 1));
  assert(expiredRequest(status, pr, deadline));
  assert(!expiredRequest({ ...status, state: "success" }, pr, deadline));
  assert(!expiredRequest(status, { ...pr, number: 9 }, deadline));
  for (const update of [
    { state: "success" },
    { creator: fork.user },
    { description: "PR#20 123-2 full" },
    { description: "PR#21 123-1 focused" },
  ])
    assert.throws(() =>
      validatePending({ ...status, ...update }, pr, "123-1", now),
    );
  assert.throws(() => validatePending(status, pr, "123-1", now + 8 * 3600000));
});
test("signature includes the exact JSON bytes, timestamp and message identifier", () => {
  const key = Buffer.alloc(32, 7);
  const expected = createHmac("sha256", key)
    .update('test.123.{"kind":"ping"}')
    .digest("base64");
  assert.deepEqual(
    signature(
      '{"kind":"ping"}',
      "whsec_" + key.toString("base64"),
      "test",
      123,
    ),
    {
      "content-type": "application/json",
      "webhook-id": "test",
      "webhook-timestamp": "123",
      "webhook-signature": "v1," + expected,
    },
  );
  assert.throws(() => signature("{}", "invalid"));
});
test("unknown or shared changes escalate the entire release", () => {
  assert.equal(risk(["docs/a.md"]), "quick");
  assert.equal(risk(["src/pages/TrackballPage.tsx"]), "standard");
  for (const paths of [
    [],
    ["README.md", "src/hooks/useCustomSettings.ts"],
    ["package-lock.json"],
  ])
    assert.equal(risk(paths), "full");
});

test("status selection ignores matching contexts from other principals", () => {
  const trusted = {
    context,
    state: "pending",
    creator: { login: "github-actions[bot]" },
  };
  const other = {
    ...trusted,
    state: "success",
    creator: { login: "contributor" },
  };
  assert.equal(
    latestHardwareStatus([
      other,
      { ...trusted, context: "different" },
      trusted,
    ]),
    trusted,
  );
  assert.equal(latestHardwareStatus([other]), undefined);
  const error = { ...trusted, state: "error" };
  assert.equal(latestHardwareStatus([error, trusted]), error);
});

test("release success must match the PR and have a valid timestamp", () => {
  const now = Date.now();
  const status = {
    context,
    state: "success",
    creator: { login: "github-actions[bot]" },
    description: "PR#20 123-1 standard",
    created_at: new Date(now).toISOString(),
  };
  const maxAge = 7 * 86400_000;
  assert.deepEqual(readHardwareStatus(status, pr, "success", maxAge, now), {
    request: "123-1",
    profile: "standard",
  });
  for (const update of [
    { description: "PR#21 123-1 standard" },
    { description: "PR#20 123-0 standard" },
    { created_at: "invalid" },
    { created_at: new Date(now + 1).toISOString() },
  ]) {
    assert.throws(() =>
      readHardwareStatus({ ...status, ...update }, pr, "success", maxAge, now),
    );
  }
  assert.throws(() =>
    readHardwareStatus(status, pr, "success", maxAge, now + maxAge),
  );
});

test("release check workflows must run the required jobs on the exact PR revision", () => {
  const release = { ...pr, head: { ...pr.head, ref: "release/run-5" } };
  for (const [workflow, required] of Object.entries(releaseChecks)) {
    const run = {
      event: "pull_request",
      path: ".github/workflows/" + workflow,
      head_sha: sha,
      head_branch: release.head.ref,
      head_repository: repository,
      conclusion: "success",
    };
    const jobs = required.map((name) => ({ name, conclusion: "success" }));
    assert.equal(
      releaseRunPassed(run, jobs, release, workflow, required),
      true,
    );
    for (const update of [
      { event: "workflow_dispatch" },
      { path: ".github/workflows/other.yml" },
      { head_sha: "2".repeat(40) },
      { head_branch: "feature" },
      { head_repository: fork.head.repo },
      { conclusion: "failure" },
    ]) {
      assert.equal(
        releaseRunPassed(
          { ...run, ...update },
          jobs,
          release,
          workflow,
          required,
        ),
        false,
      );
    }
    assert.equal(
      releaseRunPassed(run, jobs.slice(1), release, workflow, required),
      false,
    );
    assert.equal(
      releaseRunPassed(
        run,
        jobs.map((job) => ({ ...job, conclusion: "skipped" })),
        release,
        workflow,
        required,
      ),
      false,
    );
  }
});
