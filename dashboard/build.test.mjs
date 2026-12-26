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

test("only main CI and a verified release PR head are accepted", () => {
  const release = { branch: "release/run-123", sha: run.head_sha };
  const pr = { ...run, head_branch: release.branch, event: "pull_request" };
  assert(trusted(run, workflow));
  assert(!trusted(pr, workflow));
  assert(trusted(pr, workflow, release));
  assert(!trusted({ ...pr, event: "push" }, workflow, release));
  assert(
    !trusted({ ...pr, head_branch: "development" }, workflow, {
      ...release,
      branch: "development",
    }),
  );
  assert(
    !trusted(
      { ...pr, head_repository: { full_name: "other/dya-studio" } },
      workflow,
      release,
    ),
  );
  assert(!trusted({ ...pr, head_sha: "b".repeat(40) }, workflow, release));
  assert(!trusted({ ...run, event: "pull_request_target" }, workflow));
  assert(!trusted({ ...run, path: ".github/workflows/test.yml" }, workflow));
});
test("selects only publishable fields, excluding legacy clips and validated outcomes", () => {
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
      steps: [{ title: "Connect", ms: 90, failed: false }],
    },
  ]);
  assert.equal(
    entries({ entries: [{ ...item, video: "../private.webm" }] })[0].video,
    undefined,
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
    { name: "firmware (cline46)", conclusion: "success" },
    { name: "firmware (frostortho)", conclusion: "failure" },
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
  assert.equal(result.cline46.scope, "build");
  assert(!result.frostortho);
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
  const rows = runsFor("demo", (endpoint) => {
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
  const rows = runHistory("demo", [current], undefined, (path) => {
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
      runHistory("demo", [current], undefined, () => {
        throw Error("offline");
      }),
    /offline/,
  );
});

test("only release bot PRs from this repository to main can supply candidate revisions", async () => {
  const { releasePRs, recentCommits } = await import("./build.mjs");
  const head = {
    ref: "release/run-23",
    sha: run.head_sha,
    repo: run.head_repository,
  };
  const pr = {
    number: 7,
    head,
    base: { ref: "main" },
    user: { login: "dya-studio-release[bot]" },
    created_at: run.updated_at,
  };
  for (const patch of [
    { user: { login: "other" } },
    { base: { ref: "develop" } },
    { head: { ...head, ref: "dev" } },
    { head: { ...head, repo: { full_name: "fork" } } },
  ]) {
    assert.equal(releasePRs(() => [{ ...pr, ...patch }]).size, 0);
  }
  const releases = releasePRs(() => [pr]);
  assert.equal(releases.get(head.ref).pr, 7);
  const main = "b".repeat(40);
  const parent = "c".repeat(40);
  const commit = {
    committer: { date: "2026-12-25T01:00:00Z" },
    message: "Main subject\n\nBody",
  };
  const commits = recentCommits(main, releases, () => [
    { sha: main, commit, parents: [{ sha: parent }, { sha: "d".repeat(40) }] },
    { sha: "d".repeat(40), commit, parents: [] },
    { sha: parent, commit, parents: [] },
  ]);
  assert.deepEqual(
    commits.map((c) => c.sha),
    [main, parent, head.sha],
  );
  assert.equal(commits[0].title, "Main subject");
});

test("main hardware dispatches are attributed only to matching release PR statuses", async () => {
  const { hardwareTests } = await import("./build.mjs");
  const release = { branch: "release/run-23", sha: "d".repeat(40), pr: 7 };
  const attempts = [
    {
      id: 100,
      attempt: 1,
      branch: "main",
      sha: run.head_sha,
      state: "success",
    },
    { id: 101, attempt: 1, at: "2026-12-25T03:00:00Z" },
  ];
  const status = {
    context: "dya/hardware",
    creator: { login: "github-actions[bot]" },
    state: "failure",
    updated_at: "2026-12-25T04:00:00Z",
    description: "PR#7 100-1 focused",
    target_url: "https://github.com/cormoran/dya-studio/actions/runs/678",
  };
  const tests = hardwareTests(
    attempts,
    new Map([[release.branch, release]]),
    (endpoint) => {
      assert(endpoint.startsWith("commits/" + release.sha + "/statuses"));
      return [status, { ...status, description: "PR#8 101-1 focused" }];
    },
  );
  assert.deepEqual(tests, [
    {
      ...attempts[0],
      ...release,
      at: status.updated_at,
      state: "failure",
      url: status.target_url,
    },
  ]);
});

test("delivery failures replace pending only for exact error descriptions", async () => {
  const { hardwareTests } = await import("./build.mjs");
  const release = { pr: 15, branch: "release/run-2", sha: run.head_sha };
  const pending = {
    context: "dya/hardware",
    creator: { login: "github-actions[bot]" },
    state: "pending",
    description: "PR#15 1-1 full",
    created_at: "2026-12-25T01:00:00Z",
    target_url: "https://github.com/cormoran/dya-studio/actions/runs/1",
  };
  const failure = {
    ...pending,
    state: "error",
    description: pending.description + " delivery failed",
    created_at: "2026-12-25T03:00:00Z",
  };
  const other = {
    ...pending,
    description: "PR#15 2-1 full",
    created_at: "2026-12-25T02:00:00Z",
  };
  const results = hardwareTests(
    [
      { id: 2, attempt: 1 },
      { id: 1, attempt: 1 },
    ],
    new Map([[release.branch, release]]),
    () => [{ ...failure, state: "success" }, failure, other, pending],
  );
  assert.deepEqual(
    results.map((r) => [r.id, r.state, r.at]),
    [
      [1, "error", failure.created_at],
      [2, "pending", other.created_at],
    ],
  );
});

test("an older run with the most recent retry ranks first", async () => {
  const { runsFor } = await import("./build.mjs");
  const retry = { ...run, run_attempt: 2, updated_at: "2026-12-25T12:00:00Z" };
  assert.deepEqual(
    runsFor("demo", () => ({ workflow_runs: [{ ...run, id: 200 }, retry] }))[0],
    retry,
  );
});

test("keyboard scopes use known models and distinguish actual Renode steps from build-only", async () => {
  const { keyboardScope } = await import("./build.mjs");
  const build = {
    name: "firmware (dya-dash)",
    steps: [
      { name: "Build from pinned author configuration", conclusion: "success" },
    ],
  };
  const skipped = {
    name: "renode (dya-dash)",
    steps: [{ name: "Run author firmware in Renode", conclusion: "skipped" }],
  };
  assert.deepEqual(keyboardScope("author", [build, skipped]), {
    models: ["dya-dash"],
    target: "build",
  });
  assert.deepEqual(
    keyboardScope("author", [
      {
        name: "renode (corne)",
        steps: [
          { name: "Run author firmware in Renode", conclusion: "failure" },
        ],
      },
    ]),
    { models: ["corne"], target: "renode" },
  );
  assert.deepEqual(keyboardScope("author", []), {
    models: [],
    target: "unknown",
  });
  assert.deepEqual(
    keyboardScope("compatibility", [
      { name: "Renode / cradio" },
      { name: "Renode / private" },
    ]),
    { models: ["cradio"] },
  );
});

test("local attribution follows the exact recorded hardware result, never its dispatcher", async () => {
  const { hardwareTests } = await import("./build.mjs");
  const release = { branch: "release/run-123", pr: 7, sha: run.head_sha };
  const status = {
    context: "dya/hardware",
    creator: { login: "github-actions[bot]" },
    state: "success",
    description: "PR#7 100-1 full local:@test-user",
    target_url: "https://github.com/cormoran/dya-studio/actions/runs/123",
  };
  const results = (patch) =>
    hardwareTests(
      [{ id: 100, attempt: 1, actor: "other" }],
      new Map([[release.branch, release]]),
      () => [{ ...status, ...patch }],
    );
  assert.equal(results({})[0].localUser, "test-user");
  assert.equal(
    results({ description: "PR#7 100-1 full" })[0].localUser,
    undefined,
  );
  assert.equal(results({ state: "pending" }).length, 0);
  assert.equal(
    results({ description: "PR#7 100-1 full local:@not.a.host" }).length,
    0,
  );
});

test("site bundles the four Studio palettes and logo without external styles", async (t) => {
  const { buildSite } = await import("./build.mjs");
  const { mkdtempSync, readFileSync, rmSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const out = mkdtempSync(join(tmpdir(), "dashboard-site-"));
  t.after(() => rmSync(out, { recursive: true, force: true }));
  buildSite(out);
  const read = (name) => readFileSync(join(out, name), "utf8");
  const css = read("style.css");
  assert(!css.includes("@import"));
  for (const selector of [
    ":root",
    ":root.light",
    ":root.pop",
    ":root.neutral",
  ]) {
    const block = css.split(selector + " {")[1].split("}")[0];
    for (const token of [
      "--color-bg:",
      "--color-text:",
      "--color-electric:",
      "--glass-bg:",
    ])
      assert(block.includes(token));
  }
  assert.equal(
    read("dya.svg"),
    readFileSync(new URL("../src/assets/dya.svg", import.meta.url), "utf8"),
  );
  for (const page of ["index.html", "history.html"]) {
    assert(read(page).includes('id="theme"'));
    assert(read(page).includes('src="./theme.js"'));
  }
});

test("interrupted Renode work is never reported as build-only", async () => {
  const { keyboardScope } = await import("./build.mjs");
  const target = (timing) =>
    keyboardScope("author", [
      {
        name: "firmware (corne)",
        steps: [
          {
            name: "Build from pinned author configuration",
            conclusion: "success",
          },
        ],
      },
      {
        name: "renode (corne)",
        steps: [
          {
            name: "Run author firmware in Renode",
            status: "completed",
            conclusion: "cancelled",
            ...timing,
          },
        ],
      },
    ]).target;
  const started_at = "2026-12-25T01:00:00Z";
  assert.equal(
    target({ started_at, completed_at: "2026-12-25T01:09:00Z" }),
    "renode",
  );
  assert.equal(target({ started_at, completed_at: started_at }), "unknown");
  assert.equal(target({}), "unknown");
  assert.equal(target({ status: "queued", conclusion: null }), "unknown");
});
