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
  labelApproval,
  actionsBot,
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
const manual = "workflow_dispatch";
const automated = {
  ...dispatch,
  sender: { login: actionsBot },
  inputs: { ...dispatch.inputs, label_event: "100" },
};
test("owner may dispatch a current PR, including forks, with an optional SHA pin", () => {
  for (const subject of [pr, fork, { ...pr, user: fork.user }]) {
    assert.equal(authorize(subject, dispatch, manual), "focused");
    assert.equal(
      authorize(subject, { ...dispatch, inputs: { profile: "full" } }, manual),
      "full",
    );
  }
  for (const other of [
    { ...pr, state: "closed" },
    { ...pr, base: { ...pr.base, ref: "other" } },
    { ...pr, head: { ...pr.head, repo: null } },
    { ...pr, head: { ...pr.head, sha: "2".repeat(40) } },
  ])
    assert.throws(() => authorize(other, dispatch, manual));
  assert.throws(() =>
    authorize(fork, { ...dispatch, sender: fork.user }, manual),
  );
  assert.throws(() => authorize(fork, dispatch, "pull_request"));
  assert.throws(() => authorize(fork, automated, manual));
  assert.throws(() => authorize(fork, automated, manual, "99"));
  assert.throws(() =>
    authorize(
      fork,
      { ...automated, inputs: { ...automated.inputs, expected_sha: "" } },
      manual,
      "100",
    ),
  );
  assert.equal(authorize(fork, automated, manual, "100"), "focused");
});
test("a scheduled request needs a fresh owner label and a matching pre-label head", () => {
  const now = Date.now();
  const time = (offset) => new Date(now + offset).toISOString();
  const subject = {
    ...fork,
    created_at: time(-60000),
    updated_at: time(-1000),
  };
  const entry = {
    id: 100,
    actor: repository.owner,
    event: "labeled",
    created_at: time(-1000),
    label: { name: label },
  };
  const run = {
    event: "pull_request",
    path: ".github/workflows/test.yml",
    head_branch: fork.head.ref,
    head_repository: fork.head.repo,
    head_sha: sha,
    created_at: time(-10000),
  };
  const check = (p = {}, events = [entry], runs = [run]) =>
    labelApproval({ ...subject, ...p }, events, runs, now);
  assert.equal(check(), "100");
  assert.equal(check({ labels: [] }), null);
  assert.equal(check({ updated_at: time(0) }), null);
  assert.equal(check({ head: { ...fork.head, sha: "2".repeat(40) } }), null);
  assert.equal(check({}, []), null);
  for (const patch of [
    { actor: fork.user },
    { event: "unlabeled" },
    { created_at: time(-9 * 3600000) },
  ])
    assert.equal(check({}, [entry, { ...entry, ...patch }]), null);
  assert.equal(check({}, [entry], []), null);
  for (const patch of [
    { created_at: entry.created_at },
    { head_sha: "2".repeat(40) },
  ])
    assert.equal(check({}, [entry], [{ ...run, ...patch }, run]), null);
  for (const patch of [
    { head_repository: repository },
    { head_branch: "other" },
    { event: "push" },
  ])
    assert.equal(check({}, [entry], [{ ...run, ...patch }]), null);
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
    repository,
    head_repository: repository,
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
    ...automated,
    inputs: { ...dispatch.inputs, release_run: "5" },
  };
  assert.equal(authorize(release, event, manual), "release");
  assert.throws(() => authorize(release, automated, manual, "100"));
  assert.throws(() =>
    authorize(
      release,
      { ...event, inputs: { ...event.inputs, release_run: "6" } },
      manual,
    ),
  );
  checkCandidate(release, run, commit);
  for (const field of ["actor", "triggering_actor"])
    assert.throws(() =>
      checkCandidate(release, { ...run, [field]: fork.user }, commit),
    );
  assert.throws(() => authorize({ ...release, user: pr.user }, event, manual));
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

test("optional public login is accepted only for recorded results and preserves the release checks", async () => {
  const { localLogin } = await import("./protocol.mjs");
  assert.equal(localLogin("@test-user"), "test-user");
  for (const value of [
    "",
    "a--b",
    "-user",
    "host.local",
    "a/b",
    "foo bar",
    "x".repeat(40),
  ])
    assert.throws(() => localLogin(value));
  const now = Date.now();
  const status = {
    context,
    state: "success",
    creator: { login: actionsBot },
    description: "PR#20 123-1 standard local:@test-user",
    created_at: new Date(now).toISOString(),
  };
  assert.deepEqual(readHardwareStatus(status, pr, "success", 60000, now), {
    request: "123-1",
    profile: "standard",
  });
  assert.throws(() =>
    validatePending({ ...status, state: "pending" }, pr, "123-1", now),
  );
  for (const description of [
    "PR#21 123-1 standard local:@test-user",
    "PR#20 123-1 standard local:@a local:@b",
    "PR#20 123-1 standard local:@host.local",
  ])
    assert.throws(() =>
      readHardwareStatus({ ...status, description }, pr, "success", 60000, now),
    );
});
