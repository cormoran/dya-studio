import test from "node:test";
import assert from "node:assert/strict";
import { trusted, entries, history } from "./build.mjs";

const workflow = "demo-verification.yml";
const run = {
  head_repository: { full_name: "cormoran/dya-studio" },
  path: ".github/workflows/" + workflow,
  head_sha: "a".repeat(40),
  head_branch: "main",
  event: "schedule",
  id: 100,
  run_attempt: 1,
  updated_at: "2026-12-24T10:00:00Z",
};

test("only main CI and an explicitly pinned same-repository seed are accepted", () => {
  const seed = { branch: "reviewed", sha: run.head_sha };
  const pr = { ...run, head_branch: seed.branch, event: "pull_request" };
  assert(trusted(run, workflow));
  assert(!trusted(pr, workflow));
  assert(trusted(pr, workflow, seed));
  assert(
    !trusted(
      { ...pr, head_repository: { full_name: "other/dya-studio" } },
      workflow,
      seed,
    ),
  );
  assert(!trusted({ ...pr, head_sha: "b".repeat(40) }, workflow, seed));
  assert(!trusted({ ...run, event: "pull_request_target" }, workflow));
  assert(!trusted({ ...run, path: ".github/workflows/test.yml" }, workflow));
});
test("selects only publishable fields, exact clip names and validated outcomes", () => {
  const item = {
    title: "Demo",
    duration: 100,
    outcome: "passed",
    video: "clip-0.webm",
    trace: "private",
    steps: [{ title: "Connect", ms: 90, failed: false, error: "private" }],
  };
  assert.deepEqual(entries({ entries: [item] }), [
    {
      title: item.title,
      duration: 100,
      outcome: "passed",
      video: item.video,
      steps: [{ title: "Connect", ms: 90, failed: false }],
    },
  ]);
  assert.equal(
    entries({ entries: [{ ...item, video: "../private.webm" }] })[0].video,
    null,
  );
  assert.throws(() => entries({ entries: [{ ...item, outcome: "unknown" }] }));
  assert.throws(() =>
    entries({
      entries: [{ ...item, steps: [{ ms: -1, title: "oops", failed: false }] }],
    }),
  );
});
test("preserves historical success separately and omits unknown models and log fields", () => {
  const passed = {
    at: run.updated_at,
    sha: run.head_sha,
    fw: "b".repeat(40),
    result: "success",
  };
  const last = { ...passed, result: "failure", at: "2026-12-25T10:00:00Z" };
  const clean = history({
    corne: { last: { ...last, log: "private" }, passed },
    sofle: { passed: last },
    other: { passed },
  });
  assert.deepEqual(clean.corne, { last, passed });
  assert.deepEqual(clean.sofle, { last: null, passed: null });
  assert(!Object.hasOwn(clean, "other"));
});

test("hardware separates ping and result, omits private fields and disallows other request status links", async () => {
  const { hardwareStatus } = await import("./build.mjs");
  const receipt = { kind: "test", sha: run.head_sha, pr: 7 };
  const row = {
    context: "dya/hardware",
    creator: { login: "github-actions[bot]" },
    state: "success",
    description: "PR#7 100-1 full",
    target_url: "https://github.com/cormoran/dya-studio/actions/runs/123",
    private: "x",
  };
  assert.deepEqual(hardwareStatus({ kind: "ping" }, run, [row]), {
    kind: "ping",
  });
  assert.deepEqual(hardwareStatus(receipt, run, [row]), {
    ...receipt,
    state: "success",
    url: row.target_url,
  });
  for (const patch of [
    { description: "PR#7 100-2 full" },
    { target_url: "https://private.example/" },
    { creator: { login: "other" } },
  ]) {
    assert.equal(
      hardwareStatus(receipt, run, [{ ...row, ...patch }]).state,
      null,
    );
  }
});
test("author firmware reports build-only and requires an executed Renode step", async () => {
  const { collectAuthorJobs } = await import("./build.mjs");
  const result = {};
  collectAuthorJobs(result, run, [
    { name: "firmware (dya-dash)", conclusion: "success" },
    { name: "firmware (mona2)", conclusion: "success" },
    { name: "firmware (kyria)", conclusion: "success" },
    {
      name: "renode (kyria)",
      conclusion: "success",
      steps: [{ name: "Run author firmware in Renode", conclusion: "skipped" }],
    },
    { name: "firmware (corne)", conclusion: "success" },
    {
      name: "renode (corne)",
      conclusion: "success",
      steps: [{ name: "Run author firmware in Renode", conclusion: "skipped" }],
    },
    {
      name: "renode (lily58)",
      conclusion: "success",
      steps: [{ name: "Run author firmware in Renode", conclusion: "success" }],
    },
  ]);
  assert.equal(result["dya-dash"].scope, "build");
  assert(!result.mona2);
  assert(!result.kyria);
  collectAuthorJobs(result, run, [
    {
      name: "renode (kyria)",
      conclusion: "success",
      steps: [{ name: "Run author firmware in Renode", conclusion: "success" }],
    },
  ]);
  assert.equal(result.kyria.scope, "renode");
  assert.equal(result.lily58.scope, "renode");
  assert(!result.corne);
});

test("hardware requests only use owner or automated dispatch on main", () => {
  const workflow = "hardware-test.yml";
  const target = {
    ...run,
    path: ".github/workflows/" + workflow,
    event: "workflow_dispatch",
    actor: { login: "cormoran" },
    conclusion: "success",
  };
  assert(trusted(target, workflow));
  assert(
    trusted({ ...target, actor: { login: "github-actions[bot]" } }, workflow),
  );
  for (const patch of [
    { actor: { login: "other" } },
    { head_branch: "fork" },
    { event: "pull_request_target" },
  ])
    assert(!trusted({ ...target, ...patch }, workflow));
});

test("a cancelled split experiment is distinct from passing required jobs", async () => {
  const { renodeResults } = await import("./build.mjs");
  const jobs = [
    { name: "e2e (official-unlocked)", conclusion: "success" },
    { name: "e2e (dya2-nonsplit-unlocked)", conclusion: "success" },
    { name: "Build DUT (dya2-unlocked)", conclusion: "success" },
    { name: "e2e (other)", conclusion: "success" },
  ];
  const expected = {
    "official-unlocked": "success",
    "dya2-nonsplit-unlocked": "success",
  };
  assert.deepEqual(renodeResults(jobs), expected);
  jobs.push({ name: "e2e (dya2-unlocked)", conclusion: "cancelled" });
  assert.deepEqual(renodeResults(jobs), {
    ...expected,
    "dya2-unlocked": "cancelled",
  });
});

test("history pages past 1,000 runs and deduplicates the inclusive boundary", async () => {
  const { runsFor } = await import("./build.mjs");
  const oldest = "2026-12-20T00:00:00Z";
  const rows = runsFor("demo", null, (endpoint) => {
    const query = new URLSearchParams(endpoint.split("?")[1]);
    assert.equal(query.get("branch"), "main");
    if (query.has("created")) {
      assert.equal(query.get("created"), "<=" + oldest);
      assert.equal(query.get("page"), "1");
      return {
        workflow_runs: [
          { ...run, id: 2 },
          { ...run, id: 1 },
          { ...run, id: 0, event: "pull_request" },
        ],
      };
    }
    const page = Number(query.get("page"));
    assert(page <= 10);
    return {
      workflow_runs: Array.from({ length: 100 }, (_, i) => ({
        ...run,
        id: 1001 - (page - 1) * 100 - i,
        created_at: oldest,
      })),
    };
  });
  assert.equal(rows.length, 1001);
  assert.equal(rows[0].id, 1001);
  assert.equal(rows.at(-1).id, 1);
});

test("history publishes only trusted attempts with public fields", async () => {
  const { runHistory } = await import("./build.mjs");
  const current = {
    ...run,
    run_attempt: 4,
    conclusion: "success",
    log: "private",
  };
  const rows = runHistory("demo", [current], null, (path) => {
    if (path.endsWith("/2"))
      throw Object.assign(Error(), { stderr: "HTTP 404" });
    if (path.endsWith("/3"))
      return { ...run, run_attempt: 3, event: "pull_request" };
    return { ...run, conclusion: "failure", log: "private" };
  });
  assert.deepEqual(
    rows.map((r) => [r.key, r.attempt, r.state]),
    [
      ["demo", 4, "success"],
      ["demo", 1, "failure"],
    ],
  );
  assert(!JSON.stringify(rows).includes("private"));
  assert.throws(
    () =>
      runHistory("demo", [current], null, () => {
        throw Error("offline");
      }),
    /offline/,
  );
});
