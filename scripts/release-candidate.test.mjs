import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { checkPreparation, checkReleaseSource } from "./hardware/protocol.mjs";
import { verify, bundle } from "./release-candidate.mjs";

const candidate = {
  id: "abcd1234-1234-1234-1234-123456789012",
  version: "2026.12.25.1",
  sha: "a".repeat(40),
  pr: "384",
};
const repo = { id: 42, owner: { id: 10 }, full_name: "cormoran/dya-studio" };
const pr = {
  merged: true,
  merge_commit_sha: "b".repeat(40),
  title: "chore(release): " + candidate.version,
  base: { ref: "main", repo },
  head: {
    sha: candidate.sha,
    ref: "release/run-123",
    repo,
  },
  user: { login: "github-actions[bot]" },
};

test("bind the live candidate to the original release PR and commit", () => {
  for (const login of ["github-actions[bot]", "dya-studio-release[bot]"]) {
    assert.deepEqual(
      verify(candidate, candidate.id, { ...pr, user: { login } }),
      { sha: candidate.sha, version: candidate.version, branch: pr.head.ref },
    );
  }
  assert.throws(() =>
    verify({ ...candidate, sha: pr.merge_commit_sha }, candidate.id, pr),
  );
  assert.throws(() => verify(candidate, "old", pr));
  for (const changes of [
    { merged: false },
    { head: { ...pr.head, sha: pr.merge_commit_sha } },
    { title: "another version" },
    { base: { ref: "dev" } },
    { head: { ...pr.head, ref: "main" } },
    { head: { ...pr.head, repo: { full_name: "fork/site" } } },
    { user: { login: "other" } },
  ]) {
    assert.throws(() => verify(candidate, candidate.id, { ...pr, ...changes }));
  }
});

test("only the dispatch snapshot plus the notes promotion can ship", () => {
  const run = {
    id: 123,
    repository: repo,
    head_repository: repo,
    actor: repo.owner,
    triggering_actor: repo.owner,
    event: "workflow_dispatch",
    path: ".github/workflows/release.yml",
    head_branch: "main",
    head_sha: "c".repeat(40),
  };
  const advanced = { ...pr, base: { ref: "main", repo, sha: "d".repeat(40) } };
  const commit = {
    sha: pr.head.sha,
    parents: [{ sha: run.head_sha }],
    commit: { message: pr.title },
    files: [{ filename: "src/i18n/releaseNotes.json", status: "modified" }],
  };
  checkReleaseSource(advanced, run, commit);
  assert.equal(verify(candidate, candidate.id, advanced).sha, commit.sha);
  for (const change of [
    { sha: pr.merge_commit_sha },
    { parents: [{ sha: advanced.base.sha }] },
    { parents: [...commit.parents, { sha: advanced.base.sha }] },
    {
      files: [...commit.files, { filename: "src/App.tsx", status: "modified" }],
    },
  ])
    assert.throws(() =>
      checkReleaseSource(advanced, run, { ...commit, ...change }),
    );
  for (const change of [
    { actor: { id: 11 } },
    { triggering_actor: { id: 11 } },
    { repository: { id: 43 } },
    { head_repository: { id: 43 } },
    { id: 124 },
    { head_branch: "dev" },
    { event: "push" },
  ])
    assert.throws(() =>
      checkReleaseSource(advanced, { ...run, ...change }, commit),
    );
});

test("bundle preserves absolute asset paths", () => {
  const assets = bundle("public");
  assert.ok(assets.get("/favicon.svg").size > 0);
  assert.ok([...assets.keys()].every((path) => path.startsWith("/")));
});

test("stage, notify and exit without waiting or holding deploy credentials", () => {
  const yaml = readFileSync(".github/workflows/release.yml", "utf8");
  assert.doesNotMatch(
    yaml,
    /CLOUDFLARE_API_TOKEN|wrangler|git tag "v\$VERSION"|release-candidate.mjs wait/,
  );
  assert.match(
    yaml,
    /needs: verify-publication[\s\S]*release-candidate.mjs stage[\s\S]*needs: stage-release[\s\S]*gh pr comment/,
  );
  const stage = yaml.split("  stage-release:")[1].split("  notify")[0];
  assert.match(stage, /ref: \$\{\{ github.event.pull_request.head.sha \}\}/);
  assert.equal(
    stage.match(/RELEASE_SHA: \$\{\{ github.event.pull_request.head.sha \}\}/g)
      ?.length,
    3,
  );
  assert.doesNotMatch(stage, /merge_commit_sha/);
  const finalize = readFileSync(
    ".github/workflows/release-finalize.yml",
    "utf8",
  );
  assert.match(finalize, /--field expected_sha="\$RELEASE_SHA"/);
  const desktop = readFileSync(".github/workflows/electron.yml", "utf8");
  assert.equal(
    desktop.match(/Verify the approved desktop revision/g)?.length,
    2,
  );
  assert.match(
    finalize,
    /inputs.candidate_id[\s\S]*release-candidate.mjs verify[\s\S]*git tag "v\$VERSION"[\s\S]*gh release create[\s\S]*gh workflow run electron.yml/,
  );
});

test("the successful preparation must belong to this attempt on first-parent main", () => {
  const run = { id: 123, run_attempt: 1, head_sha: "a".repeat(40) };
  const job = {
    name: "prepare-release",
    run_id: 123,
    run_attempt: 1,
    head_sha: run.head_sha,
    conclusion: "success",
  };
  const main = ["b".repeat(40), run.head_sha];
  checkPreparation(run, [job], main);
  assert.throws(() => checkPreparation(run, [job], main.slice(0, 1)));
  for (const patch of [
    { run_id: 124 },
    { run_attempt: 2 },
    { head_sha: main[0] },
    { conclusion: "failure" },
    { name: "other" },
  ])
    assert.throws(() => checkPreparation(run, [{ ...job, ...patch }], main));
});

test("release CI checks out the head for Web, Demo, Renode and overlays", () => {
  const demo = readFileSync(".github/workflows/demo-verification.yml", "utf8");
  assert.match(
    demo,
    /fetch-depth: 2[\s\S]*if: github\.event_name == 'pull_request' && startsWith\(github.head_ref, 'release\/run-'\)[\s\S]*git rev-parse HEAD\^2[\s\S]*git switch --detach HEAD\^2/,
  );
  for (const [workflow, count] of [
    ["test", 1],
    ["renode-webserial-e2e", 3],
  ]) {
    const yaml = readFileSync(`.github/workflows/${workflow}.yml`, "utf8");
    const refs = yaml
      .split("\n")
      .filter((line) => line.includes("ref:") && line.includes("release/run-"));
    assert.equal(refs.length, count);
    for (const ref of refs)
      assert.match(
        ref,
        /github\.event\.pull_request\.head\.sha \|\| github\.sha/,
      );
  }
});

test("release stages only the public widget key and keeps the AI API separate", () => {
  const yaml = readFileSync(".github/workflows/release.yml", "utf8");
  assert.match(
    yaml,
    /VITE_SETTINGS_AI_RELEASE_SITE_KEY: \$\{\{ vars\.SETTINGS_AI_RELEASE_SITE_KEY \}\}/,
  );
  assert.doesNotMatch(
    yaml,
    /TURNSTILE_SECRET|OPENROUTER_API_KEY|VITE_SETTINGS_AI_TURNSTILE_SITE_KEY/,
  );
  const api = readFileSync("wrangler.ai-release.toml", "utf8");
  assert.doesNotMatch(api, /\[assets\]|dya-studio-dev/);
  assert.match(api, /workers_dev = false/);
  assert.match(api, /preview_urls = false/);
  assert.match(api, /required = \["TURNSTILE_SECRET"\]/);
  assert.match(api, /SETTINGS_AI_GATEWAY = "dya-studio-release"/);
  const origin = "https://studio.dya.cormoran.works";
  assert.ok(api.includes('SETTINGS_AI_ORIGIN = "' + origin + '"'));
  assert.deepEqual(
    JSON.parse(api.match(/routes = (\[[^\]]*\])/)[1].replace(/,\s*\]/, "]")),
    [
      origin + "/api/settings-ai",
      origin + "/api/settings-ai/session",
      origin + "/api/settings-ai/admin",
    ],
  );
});
