import authorCatalog from "../scripts/author-config/profiles.json" with { type: "json" };
import { parseReport } from "./ble-report.mjs";
import { resultLocation } from "../scripts/hardware/protocol.mjs";
import { buildCoverage } from "./coverage.mjs";
import { execFileSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const repo = "cormoran/dya-studio";
const sha = /^[0-9a-f]{40}$/;
const day = 86400000;
const workflows = {
  demo: "demo-verification.yml",
  compatibility: "keyboard-compatibility.yml",
  renode: "renode-webserial-e2e.yml",
  ci: "test.yml",
  author: "author-config.yml",
  hardware: "hardware-test.yml",
  ble: "ble-report.yml",
};
const models = ["corne", "lily58", "sofle", "cradio"];
const gh = (endpoint, limit = 8 * 1024 * 1024) =>
  execFileSync("gh", ["api", "repos/" + repo + "/" + endpoint], {
    maxBuffer: limit,
    stdio: ["ignore", "pipe", "pipe"],
  });
const api = (endpoint) => JSON.parse(gh(endpoint));
const validTime = (v) =>
  typeof v === "string" && Number.isFinite(Date.parse(v));
const number = (n) => Number.isSafeInteger(n) && n >= 0;
const short = (s) => typeof s === "string" && s.length <= 200;
const statuses = [
  "success",
  "failure",
  "cancelled",
  "skipped",
  "neutral",
  "action_required",
  "timed_out",
  "startup_failure",
  "stale",
  "pending",
  "queued",
  "in_progress",
  "waiting",
  "requested",
];
const outcomes = ["passed", "failed", "timedOut", "skipped", "interrupted"];
export function trusted(run, workflow, release) {
  if (
    run.head_repository?.full_name !== repo ||
    run.path !== ".github/workflows/" + workflow ||
    !sha.test(run.head_sha) ||
    !number(run.id) ||
    !number(run.run_attempt) ||
    !validTime(run.updated_at)
  )
    return false;
  if (workflow === workflows.ble)
    return (
      run.head_branch === "main" &&
      run.event === "workflow_dispatch" &&
      run.actor?.login === "cormoran" &&
      run.run_attempt === 1 &&
      run.conclusion === "success"
    );
  if (workflow === workflows.hardware) {
    return (
      run.head_branch === "main" &&
      run.event === "workflow_dispatch" &&
      ["cormoran", "github-actions[bot]"].includes(run.actor?.login)
    );
  }
  if (
    run.head_branch === "main" &&
    ["push", "schedule", "workflow_dispatch"].includes(run.event)
  )
    return true;
  return (
    !!release &&
    /^release\/run-[1-9]\d*$/.test(release.branch) &&
    run.head_branch === release.branch &&
    run.head_sha === release.sha &&
    run.event === "pull_request"
  );
}

function* pages(endpoint, request) {
  for (let page = 1; ; page++) {
    const batch = request(
      endpoint +
        (endpoint.includes("?") ? "&" : "?") +
        "per_page=100&page=" +
        page,
    );
    yield* batch;
    if (batch.length < 100) break;
  }
}

export function releasePRs(request = api) {
  const releases = new Map();
  for (const pr of pages("pulls?state=all&base=main", request)) {
    if (
      pr.base.ref !== "main" ||
      pr.head.repo?.full_name !== repo ||
      !["dya-studio-release[bot]", "github-actions[bot]"].includes(
        pr.user.login,
      ) ||
      !/^release\/run-[1-9]\d*$/.test(pr.head.ref) ||
      !sha.test(pr.head.sha) ||
      !number(pr.number) ||
      !validTime(pr.created_at)
    )
      continue;
    releases.set(pr.head.ref, {
      branch: pr.head.ref,
      sha: pr.head.sha,
      pr: pr.number,
      at: pr.created_at,
      title: "リリース PR #" + pr.number,
    });
  }
  return releases;
}

export function recentCommits(main, releases, request = api) {
  const commits = [...releases.values()];
  let next = main;
  for (const item of pages("commits?sha=" + main, request)) {
    if (item.sha !== next) continue;
    const at = item.commit.committer.date;
    assert(sha.test(item.sha) && validTime(at));
    commits.push({
      branch: "main",
      sha: item.sha,
      at,
      title: item.commit.message.split("\n")[0].slice(0, 160),
    });
    next = item.parents[0]?.sha;
    if (!next || commits.length - releases.size >= 20) break;
  }
  return commits
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    .slice(0, 20);
}

function branchRuns(base, request) {
  const runs = new Map();
  let until = "";
  for (let page = 1; ; page++) {
    let batch;
    try {
      batch = request(base + until + "&page=" + page).workflow_runs;
    } catch (error) {
      if (page === 1 && !until && /HTTP 404/.test(String(error.stderr))) break;
      throw error;
    }
    for (const run of batch) {
      runs.set(run.id, run);
    }
    if (batch.length < 100) break;
    // Filtered searches stop at 1,000. Include the boundary second and deduplicate IDs.
    if (page === 10) {
      const oldest = batch.at(-1).created_at;
      assert(validTime(oldest));
      const next = "&created=" + encodeURIComponent("<=" + oldest);
      assert(next !== until, "Run history pagination stalled");
      until = next;
      page = 0;
    }
  }
  return [...runs.values()];
}

function newestRun(a, b) {
  return (
    Date.parse(b.updated_at) - Date.parse(a.updated_at) ||
    b.id - a.id ||
    b.run_attempt - a.run_attempt
  );
}
function newestResult(a, b) {
  return (
    Date.parse(b.at) - Date.parse(a.at) || b.id - a.id || b.attempt - a.attempt
  );
}

export function runsFor(key, request = api) {
  const workflow = workflows[key];
  return branchRuns(
    "actions/workflows/" + workflow + "/runs?per_page=100&branch=main",
    request,
  )
    .flatMap((run) => {
      if (key !== "ble" || run.run_attempt === 1) return [run];
      // A rerun cannot publish but must not hide a previous report.
      if (!number(run.id) || run.actor?.login !== "cormoran") return [];
      try {
        const original = request(`actions/runs/${run.id}/attempts/1`);
        return original.id === run.id && original.head_sha === run.head_sha
          ? [original]
          : [];
      } catch (error) {
        if (/HTTP 404/.test(String(error.stderr))) return [];
        throw error;
      }
    })
    .filter((run) => trusted(run, workflow))
    .sort(newestRun);
}

function releaseRuns(releases) {
  const runs = [];
  for (const release of releases.values()) {
    for (const run of branchRuns(
      "actions/runs?per_page=100&event=pull_request&branch=" +
        encodeURIComponent(release.branch),
      api,
    )) {
      if (
        run.head_branch === release.branch &&
        Object.values(workflows).some((workflow) =>
          trusted(run, workflow, release),
        )
      ) {
        runs.push({ ...run, pr: release.pr });
      }
    }
  }
  return runs;
}

// The publisher's SHA, timestamp and success describe delivery only.
export function benchReports(runs) {
  return runs
    .filter((run) => trusted(run, workflows.ble))
    .flatMap((run) => {
      const report = parseReport(run.display_title);
      if (!report || Date.parse(report.at) > Date.parse(run.updated_at))
        return [];
      return [{ ...publicRun(run), ...report }];
    })
    .sort(newestResult);
}

export function runHistory(key, runs, releases = new Map(), request = api) {
  const rows = [];
  for (const run of runs) {
    rows.push({ key, ...publicRun(run) });
    for (let attempt = 1; attempt < run.run_attempt; attempt++) {
      let previous;
      try {
        previous = request(`actions/runs/${run.id}/attempts/${attempt}`);
      } catch (error) {
        if (/HTTP 404/.test(String(error.stderr))) continue;
        throw error;
      }
      if (
        previous.id === run.id &&
        previous.run_attempt === attempt &&
        previous.head_sha === run.head_sha &&
        previous.head_branch === run.head_branch &&
        trusted(previous, workflows[key], releases.get(run.head_branch))
      )
        rows.push({ key, ...publicRun({ ...previous, pr: run.pr }) });
    }
  }
  return rows;
}

function publicRun(run) {
  if (!run) return null;
  const state = run.conclusion || run.status;
  return {
    ...(number(run.pr) ? { pr: run.pr } : {}),
    id: run.id,
    attempt: run.run_attempt,
    sha: run.head_sha,
    branch: run.head_branch,
    at: run.updated_at,
    state: statuses.includes(state) ? state : "unknown",
  };
}
export function history(data) {
  const row = (v) =>
    v &&
    validTime(v.at) &&
    sha.test(v.sha) &&
    sha.test(v.fw) &&
    ["success", "failure", "blocked"].includes(v.result)
      ? { at: v.at, sha: v.sha, fw: v.fw, result: v.result }
      : null;
  return Object.fromEntries(
    models.map((m) => [
      m,
      {
        last: row(data[m]?.last),
        passed:
          data[m]?.passed?.result === "success" ? row(data[m].passed) : null,
      },
    ]),
  );
}
export function entries(data) {
  assert(Array.isArray(data.entries) && data.entries.length <= 100);
  return data.entries.map((e) => {
    assert(
      short(e.title) &&
        outcomes.includes(e.outcome) &&
        number(e.duration) &&
        Array.isArray(e.steps) &&
        e.steps.length <= 200,
    );
    return {
      title: e.title,
      outcome: e.outcome,
      duration: e.duration,
      steps: e.steps.map((s) => {
        assert(short(s.title) && typeof s.failed === "boolean" && number(s.ms));
        return { title: s.title, ms: s.ms, failed: s.failed };
      }),
    };
  });
}
const authorProfiles = Object.entries(authorCatalog).filter(
  ([, profile]) => profile.project,
);
export function keyboardScope(key, jobs) {
  if (key === "compatibility") {
    return {
      models: models.filter((model) =>
        jobs.some((job) => job.name === "Renode / " + model),
      ),
    };
  }
  const steps = jobs.flatMap((job) => job.steps ?? []);
  const ran = (step) =>
    step.status === "in_progress" ||
    ["success", "failure", "timed_out"].includes(step.conclusion) ||
    (step.conclusion === "cancelled" &&
      Date.parse(step.completed_at) > Date.parse(step.started_at));
  const renode = steps.filter(
    (step) => step.name === "Run author firmware in Renode",
  );
  const build = steps.some(
    (step) =>
      (step.name === "Build from pinned author configuration" ||
        step.name === "Describe build-only coverage") &&
      ran(step),
  );
  const target = renode.some(ran)
    ? "renode"
    : build && renode.every((step) => step.conclusion === "skipped")
      ? "build"
      : "unknown";
  return {
    target,
    models: authorProfiles
      .map(([model]) => model)
      .filter((model) =>
        jobs.some(
          (job) =>
            job.name === "firmware (" + model + ")" ||
            job.name === "renode (" + model + ")",
        ),
      ),
  };
}
export function collectAuthorJobs(result, run, jobs) {
  for (const [model, profile] of authorProfiles) {
    const emulator = profile.renode === true;
    const job = jobs.find(
      (j) =>
        j.name === (emulator ? "renode" : "firmware") + " (" + model + ")" &&
        j.conclusion === "success",
    );
    if (
      job &&
      (!emulator ||
        job.steps?.some(
          (step) =>
            step.name === "Run author firmware in Renode" &&
            step.conclusion === "success",
        )) &&
      !result[model]
    ) {
      result[model] = {
        run: publicRun(run),
        scope: emulator ? "renode" : "build",
      };
    }
  }
}
export function hardwareStatus(receipt, run, statuses) {
  if (receipt.kind === "ping") return { kind: "ping" };
  assert(
    receipt.kind === "test" &&
      number(receipt.pr) &&
      receipt.pr > 0 &&
      sha.test(receipt.sha),
  );
  const prefix =
    "PR#" + receipt.pr + " " + run.id + "-" + run.run_attempt + " ";
  const profiles = ["focused", "full", "quick", "standard"];
  const row = statuses.find(
    (s) =>
      s.context === "dya/hardware" &&
      s.creator?.login === "github-actions[bot]" &&
      typeof s.description === "string" &&
      s.description.startsWith(prefix) &&
      profiles.some(
        (profile) =>
          resultLocation(s.description, s.state).description ===
            prefix + profile ||
          (s.state === "error" &&
            s.description === prefix + profile + " delivery failed"),
      ) &&
      ["pending", "success", "failure", "error"].includes(s.state) &&
      /^https:\/\/github\.com\/cormoran\/dya-studio\/actions\/runs\/[1-9]\d*$/.test(
        s.target_url,
      ),
  );
  const { localUser } = resultLocation(row?.description, row?.state);
  const at = row?.updated_at ?? row?.created_at;
  return {
    ...(localUser ? { localUser } : {}),
    ...(validTime(at) ? { at } : {}),
    kind: "test",
    pr: receipt.pr,
    sha: receipt.sha,
    state: row?.state ?? null,
    url: row?.target_url ?? null,
  };
}
// The dispatch runs on main even for development PRs. Attribute only a
// verified status on a release head to the actual revision under test.
export function hardwareTests(attempts, releases, request = api) {
  const tests = [];
  for (const release of releases.values()) {
    const statuses = [
      ...pages("commits/" + release.sha + "/statuses", request),
    ];
    for (const run of attempts) {
      const status = hardwareStatus(
        { kind: "test", pr: release.pr, sha: release.sha },
        { id: run.id, run_attempt: run.attempt },
        statuses,
      );
      if (status.state)
        tests.push({
          ...run,
          pr: release.pr,
          branch: release.branch,
          sha: release.sha,
          ...(status.localUser ? { localUser: status.localUser } : {}),
          at: status.at ?? run.at,
          state: status.state,
          url: status.url,
        });
    }
  }
  return tests.sort(newestResult);
}
function archive(run, name, temp) {
  const artifact = api(
    "actions/runs/" + run.id + "/artifacts?per_page=100",
  ).artifacts.find((a) => a.name === name && !a.expired);
  if (!artifact) return null;
  assert(number(artifact.id) && artifact.size_in_bytes <= 100 * 1024 * 1024);
  const path = join(temp, String(artifact.id) + ".zip");
  writeFileSync(
    path,
    gh("actions/artifacts/" + artifact.id + "/zip", 100 * 1024 * 1024),
  );
  // Read only exact, builder-selected members, without extracting archive paths.
  return (name, limit) =>
    execFileSync("unzip", ["-p", path, name], { maxBuffer: limit });
}
function demoReport(read, run, expires) {
  const items = entries(JSON.parse(read("summary.json", 1048576)));
  return {
    run: publicRun(run),
    expires: new Date(expires).toISOString(),
    entries: items,
  };
}

// Archive the triggering run even when a newer run already owns the dashboard.
export function prepareArchive(out, env = process.env) {
  assert(
    /^[1-9]\d*$/.test(env.DEMO_RUN) && /^[1-9]\d*$/.test(env.DEMO_ATTEMPT),
  );
  const run = api(
    "actions/runs/" + env.DEMO_RUN + "/attempts/" + env.DEMO_ATTEMPT,
  );
  assert(
    trusted(run, workflows.demo) &&
      run.status === "completed" &&
      String(run.id) === env.DEMO_RUN &&
      String(run.run_attempt) === env.DEMO_ATTEMPT,
  );
  const expires = Date.parse(run.run_started_at || run.created_at) + 7 * day;
  assert(expires > Date.now());
  mkdirSync(out, { recursive: true });
  assert.equal(readdirSync(out).length, 0);
  const tmp = mkdtempSync(join(tmpdir(), "demo-archive-"));
  try {
    const read = archive(run, "demo-timeline-" + run.run_attempt, tmp);
    assert(read, "Missing Demo artifact");
    const demo = demoReport(read, run, expires);
    writeFileSync(join(out, "data.json"), JSON.stringify({ demo }));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

// The manual split experiment can time out while both required jobs pass.
export function renodeResults(jobs) {
  const results = {};
  for (const id of [
    "official-unlocked",
    "dya2-nonsplit-unlocked",
    "dya2-unlocked",
  ]) {
    const job = jobs.find((item) => item.name === "e2e (" + id + ")");
    const state = job?.conclusion ?? job?.status;
    if (statuses.includes(state)) results[id] = state;
  }
  return results;
}

// Share Studio's palette without pulling the app bundle or remote font imports into the Worker.
export function buildSite(out) {
  const src = join(import.meta.dirname, "../src");
  const site = join(import.meta.dirname, "site");
  cpSync(site, out, { recursive: true });
  cpSync(join(src, "assets/dya.svg"), join(out, "dya.svg"));
  const palettes = ["index.css", "themes/pop.css", "themes/neutral.css"].map(
    (file) => {
      const css = readFileSync(join(src, file), "utf8");
      const blocks = css.match(
        /:root(?:\.(?:light|pop|neutral))?\s*\{[^{}]*\}/g,
      );
      assert(blocks?.length, "Missing Studio theme in " + file);
      return blocks.join("\n");
    },
  );
  writeFileSync(
    join(out, "style.css"),
    [...palettes, readFileSync(join(site, "style.css"), "utf8")].join("\n"),
  );
}

export function build(out) {
  mkdirSync(out, { recursive: true });
  assert.equal(readdirSync(out).length, 0, "Output directory must be empty");
  const tmp = mkdtempSync(join(tmpdir(), "studio-results-"));
  try {
    const data = {
      updated: new Date().toISOString(),
      main: api("commits/main").sha,
      runs: {},
      demo: null,
      history: history({}),
      historyRun: null,
      authorHistory: {},
      authorProfiles: Object.fromEntries(
        authorProfiles.map(([model, { name, mode, renode }]) => [
          model,
          { name, mode, renode },
        ]),
      ),
    };
    assert(sha.test(data.main));
    const releases = releasePRs();
    const commits = recentCommits(data.main, releases);
    const candidates = releaseRuns(releases);
    const timeline = [];
    for (const key of Object.keys(workflows)) {
      const runs = runsFor(key);
      runs.push(
        ...candidates.filter(
          (run) => run.path === ".github/workflows/" + workflows[key],
        ),
      );
      runs.sort(newestRun);
      if (key === "ble") {
        const reports = benchReports(runs);
        timeline.push(...reports);
        for (const transport of ["ble", "usb"]) {
          data.runs[transport] =
            reports.find((r) => r.key === transport) ?? null;
        }
        continue;
      }
      const attempts = runHistory(key, runs, releases);
      if (key === "hardware") {
        const tests = hardwareTests(attempts, releases);
        timeline.push(...tests);
        data.runs.hardware = tests[0] ?? null;
        continue;
      }
      timeline.push(...attempts);
      if (key === "renode" && runs[0]?.status === "completed") {
        const current = runs[0];
        data.renodeResults = renodeResults(
          api(
            `actions/runs/${current.id}/attempts/${current.run_attempt}/jobs?per_page=100`,
          ).jobs,
        );
      }
      data.runs[key] = publicRun(runs[0]);
      if (key === "author" || key === "compatibility") {
        const recent = new Map(
          runs
            .filter((r) => r.status === "completed")
            // Cover the full daily rotation even with some on-demand runs.
            .slice(0, 30)
            .map((r) => [r.id, r]),
        );
        for (const attempt of attempts) {
          let jobs;
          try {
            jobs = api(
              `actions/runs/${attempt.id}/attempts/${attempt.attempt}/jobs?per_page=100`,
            ).jobs;
          } catch (error) {
            if (!/HTTP 404/.test(String(error.stderr))) throw error;
            jobs = [];
          }
          Object.assign(attempt, keyboardScope(key, jobs));
          const run = recent.get(attempt.id);
          if (key === "author" && run?.run_attempt === attempt.attempt)
            collectAuthorJobs(data.authorHistory, run, jobs);
        }
        data.runs[key] = attempts[0] ?? null;
      }
      if (!["demo", "compatibility"].includes(key)) continue;
      for (const run of runs
        .filter((r) => r.head_branch === "main" && r.status === "completed")
        .slice(0, 40)) {
        // A rerun must not extend the original recording window.
        const expires =
          Math.min(
            Date.parse(run.updated_at),
            Date.parse(run.run_started_at || run.created_at),
          ) +
          7 * day;
        if (key === "demo" && !(expires > Date.now())) continue;
        const read = archive(
          run,
          key === "demo"
            ? "demo-timeline-" + run.run_attempt
            : "compatibility-history",
          tmp,
        );
        if (!read) continue;
        if (key === "compatibility") {
          data.history = history(
            JSON.parse(read("compatibility-history.json", 1048576)),
          );
          data.historyRun = publicRun(run);
        } else {
          data.demo = demoReport(read, run, expires);
        }
        break;
      }
    }
    timeline.sort(newestResult);
    writeFileSync(
      join(out, "history.json"),
      JSON.stringify({
        updated: data.updated,
        main: data.main,
        commits,
        timeline,
        authorProfiles: data.authorProfiles,
      }) + "\n",
    );
    data.hardware = timeline
      .filter((r) => ["hardware", "usb", "ble"].includes(r.key))
      .map(({ id, attempt, pr, key, sha, at, state }) => ({
        id,
        attempt,
        pr,
        key,
        sha,
        at,
        state,
      }));
    data.coverage = buildCoverage(data.demo);
    buildSite(out);
    writeFileSync(join(out, "data.json"), JSON.stringify(data) + "\n");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  assert(process.argv[2], "Usage: node dashboard/build.mjs OUTPUT_DIR");
  if (process.argv[3] === "--archive") prepareArchive(resolve(process.argv[2]));
  else build(resolve(process.argv[2]));
}
