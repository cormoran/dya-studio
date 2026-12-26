import assert from "node:assert/strict";
import test from "node:test";
import { ownerResult } from "./owner-result.mjs";
import { actionsBot, app, context } from "./protocol.mjs";

function fixture() {
  const sha = "a".repeat(40);
  const repo = "cormoran/dya-studio";
  const base = "repos/" + repo + "/";
  const creator = { login: actionsBot },
    owner = { login: "cormoran" };
  const report = {
    pr: 42,
    sha,
    request: "70-1",
    profile: "full",
    result: "success",
    usb: true,
    ble: true,
    split: true,
    restored: true,
  };
  const pull = {
    number: 42,
    state: "open",
    user: { login: app },
    title: "chore(release): 2026.05.04.0",
    head: { sha, ref: "release/run-25", repo: { id: 1 } },
    base: { ref: "main", repo: { id: 1 } },
  };
  const status = {
    creator,
    context,
    id: 33,
    state: "pending",
    created_at: new Date(Date.now() - 500).toISOString(),
    description: "PR#42 70-1 full",
    target_url: "https://github.com/" + repo + "/actions/runs/81",
  };
  const run = {
    id: 81,
    actor: owner,
    triggering_actor: owner,
    path: ".github/workflows/hardware-result.yml",
    head_branch: "main",
    head_sha: "c".repeat(40),
    event: "workflow_dispatch",
    status: "completed",
    conclusion: "success",
  };
  const review = {
    state: "APPROVED",
    user: creator,
    body: "Verified release " + sha + " · 70-1 · full",
    commit_id: sha,
  };
  const posts = [];
  const f = {
    pull,
    owner,
    status,
    report,
    run,
    review,
    posts,
    settle: () => {
      status.state = report.result;
      status.id = 34;
    },
  };
  function api(path, body, paginate) {
    if (path === "user") return owner;
    assert(path.startsWith(base));
    const action = path.slice(base.length);
    if (body) {
      assert.equal(action, "actions/workflows/hardware-result.yml/dispatches");
      posts.push(body);
      return;
    }
    if (action.startsWith("contents/scripts/hardware/release-checks.mjs?ref="))
      return { sha: f.moduleSha ?? "626e7548b32ffd8c14b550733a00b0ff146d2f6d" };
    if (action === "pulls/42") return pull;
    if (action === "actions/runs/81") return run;
    assert(paginate);
    if (action === "commits/" + sha + "/statuses?per_page=100")
      return [[], [status]];
    if (action === "pulls/42/reviews?per_page=100") return [[], [review]];
    assert.fail(action);
  }
  f.invoke = (mode = "submit") =>
    ownerResult(report, mode, api, async () => f.settle());
  return f;
}

test("only fixed public inputs leave the owner, recheck without resubmitting", async () => {
  const f = fixture();
  await assert.rejects(f.invoke("check"), /unconfirmed/);
  assert.equal(f.posts.length, 0);
  const receipt = await f.invoke();
  assert.deepEqual(receipt, {
    pr: 42,
    sha: f.report.sha,
    request: "70-1",
    profile: "full",
    result: "success",
    status_id: 34,
    run_id: 81,
    approved: true,
  });
  assert.deepEqual(await f.invoke(), receipt);
  assert.deepEqual(f.posts, [
    {
      ref: "main",
      inputs: {
        pr: "42",
        expected_sha: f.report.sha,
        request: "70-1",
        result: "success",
        usb: "true",
        ble: "true",
        split: "true",
        restored: "true",
      },
    },
  ]);
});
test("refuse incomplete, stale, external and unreviewed requests before dispatch", async () => {
  for (const change of [
    ...["usb", "ble", "split", "restored"].map(
      (key) => (f) => (f.report[key] = false),
    ),
    (f) => (f.report.private = "not public"),
    (f) => (f.report.usb = "true"),
    (f) => (f.report.request = "70-2"),
    (f) => (f.report.profile = "quick"),
    (f) => (f.pull.head.sha = "b".repeat(40)),
    (f) => (f.pull.state = "closed"),
    (f) => (f.pull.head.repo.id = 7),
    (f) => (f.owner.login = "other"),
    (f) => (f.status.creator = { login: "other" }),
    (f) =>
      (f.status.created_at = new Date(Date.now() - 9 * 3600000).toISOString()),
    (f) => (f.status.state = "failure"),
  ]) {
    const f = fixture();
    change(f);
    await assert.rejects(f.invoke());
    assert.equal(f.posts.length, 0);
  }
});
test("failed or incomplete attempts cannot be interpreted as approvals", async () => {
  for (const result of ["error", "failure"]) {
    const f = fixture();
    Object.assign(f.report, { result, restored: false, split: false });
    assert.equal((await f.invoke()).approved, false);
    assert.deepEqual(Object.keys(f.posts[0].inputs), [
      "pr",
      "expected_sha",
      "request",
      "result",
    ]);
  }
});
test("unconfirmed or wrong workflow never produces a receipt or automatic retry", async () => {
  for (const change of [
    (f) => (f.settle = () => {}),
    (f) => (f.run.conclusion = "failure"),
    (f) => (f.run.status = "in_progress"),
    (f) => (f.run.event = "schedule"),
    (f) => (f.run.path = "other"),
    (f) => (f.status.target_url = "https://example.com"),
    (f) => (f.settle = () => (f.status.description = "PR#42 77-1 full")),
  ]) {
    const f = fixture();
    change(f);
    await assert.rejects(f.invoke());
    assert.equal(f.posts.length, 1);
  }
});
test("approval remains separate and bound to the current result", async () => {
  for (const change of [
    (r) => (r.state = "DISMISSED"),
    (r) => (r.body = "other"),
    (r) => (r.commit_id = "b".repeat(40)),
    (r) => (r.user = { login: "other" }),
  ]) {
    const f = fixture();
    change(f.review);
    f.settle();
    assert.equal((await f.invoke("check")).approved, false);
    assert.equal(f.posts.length, 0);
  }
});

test("legacy approval cannot become a four-check receipt", async () => {
  const f = fixture();
  f.moduleSha = "old";
  await assert.rejects(f.invoke(), /Unknown release checks/);
  f.settle();
  await assert.rejects(f.invoke("check"), /Unknown release checks/);
  assert.equal(f.posts.length, 0);
});
