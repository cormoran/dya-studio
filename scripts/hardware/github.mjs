import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { readFileSync, appendFileSync } from "node:fs";
import {
  checkCandidate,
  checkPreparation,
  checkReleaseSource,
  context,
  latestHardwareStatus,
  labelApproval,
  releaseChecks,
  releaseRun,
  releaseRunPassed,
  risk,
} from "./protocol.mjs";

export const event = JSON.parse(
  readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"),
);
export const repo = process.env.GITHUB_REPOSITORY;
export const runUrl = `https://github.com/${repo}/actions/runs/${process.env.GITHUB_RUN_ID}`;
function ghJson(args, input) {
  try {
    const raw = execFileSync("gh", args, {
      input,
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
      stdio: ["pipe", "pipe", "pipe"],
    });
    return raw ? JSON.parse(raw) : null;
  } catch {
    throw Error("GitHub API operation failed.");
  }
}
export function publicUser(login) {
  const user = ghJson(["api", "users/" + login]);
  assert(
    user.type === "User" && user.login.toLowerCase() === login.toLowerCase(),
    "Expected a GitHub user",
  );
  return user.login;
}
export function api(path, body, method = body ? "POST" : "GET") {
  const args = ["api", "--method", method, `repos/${repo}/${path}`];
  if (body) args.push("--input", "-");
  return ghJson(args, JSON.stringify(body));
}
export function list(path) {
  return ghJson(["api", "--paginate", "--slurp", `repos/${repo}/${path}`]);
}
export function summary(text) {
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, text + "\n");
}
export function getPr() {
  const n =
    event.inputs?.pr ??
    event.pull_request?.number ??
    event.workflow_run?.pull_requests?.[0]?.number;
  assert(/^[1-9]\d*$/.test(String(n)));
  return api("pulls/" + n);
}
export function candidate(pr, draftRun) {
  const run = api("actions/runs/" + (draftRun ?? releaseRun(pr)));
  const commit = api("commits/" + pr.head.sha);
  if (draftRun) checkReleaseSource(pr, run, commit);
  else checkCandidate(pr, run, commit);
  const jobs = api(
    `actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`,
  ).jobs;
  // The trusted workflow checkout is main at this stage, including after merge.
  const history = execFileSync("git", ["rev-list", "--first-parent", "HEAD"], {
    encoding: "utf8",
  });
  checkPreparation(run, jobs, history.split("\n"));
  return { base: run.head_sha };
}
export function releaseProfile(base) {
  let last;
  try {
    last = api("releases/latest");
  } catch {
    return "full";
  }
  if (!/^v\d+\.\d+\.\d+\.\d+$/.test(last.tag_name)) return "full";
  const diff = api(`compare/${last.tag_name}...${base}`);
  if (
    diff.status !== "ahead" ||
    diff.files.length >= 300 ||
    diff.files.some((f) => f.previous_filename)
  )
    return "full";
  return risk(diff.files.map((f) => f.filename));
}
export function current(pr) {
  return latestHardwareStatus(
    list(`commits/${pr.head.sha}/statuses?per_page=100`).flat(),
  );
}
export function verificationPassed(pr) {
  for (const [workflow, required] of Object.entries(releaseChecks)) {
    const query = new URLSearchParams({
      event: "pull_request",
      head_sha: pr.head.sha,
      branch: pr.head.ref,
      per_page: "1",
    });
    const [run] = api(
      `actions/workflows/${workflow}/runs?${query}`,
    ).workflow_runs;
    const jobs =
      run?.conclusion === "success"
        ? list(
            `actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`,
          ).flatMap((page) => page.jobs)
        : [];
    if (!releaseRunPassed(run, jobs, pr, workflow, required)) return false;
  }
  return true;
}
export function record(pr, state, description) {
  api("statuses/" + pr.head.sha, {
    context,
    state,
    description,
    target_url: runUrl,
  });
  summary(`PR #${pr.number} · ${pr.head.sha} · **${state}** · ${description}`);
}

export function approvalFor(pr) {
  const events = list(`issues/${pr.number}/events?per_page=100`).flat();
  const query = new URLSearchParams({
    event: "pull_request",
    branch: pr.head.ref,
    per_page: "100",
  });
  const runs = api("actions/workflows/test.yml/runs?" + query).workflow_runs;
  return labelApproval(pr, events, runs);
}
