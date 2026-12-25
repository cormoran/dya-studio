import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { checkReleaseSource } from "./hardware/protocol.mjs";
import { verify, bundle } from "./release-candidate.mjs";

const candidate = {
  id: "abcd1234-1234-1234-1234-123456789012",
  version: "2026.12.25.1",
  sha: "a".repeat(40),
  pr: "384",
};
const pr = {
  merged: true,
  merge_commit_sha: "b".repeat(40),
  title: "chore(release): " + candidate.version,
  base: { ref: "main" },
  head: {
    sha: candidate.sha,
    ref: "release/run-123",
    repo: { full_name: "cormoran/dya-studio" },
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
    event: "workflow_dispatch",
    path: ".github/workflows/release.yml",
    head_branch: "main",
    head_sha: "c".repeat(40),
  };
  const advanced = { ...pr, base: { ref: "main", sha: "d".repeat(40) } };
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
  for (const change of [{ id: 124 }, { head_branch: "dev" }, { event: "push" }])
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
    2,
  );
  assert.doesNotMatch(stage, /merge_commit_sha/);
  const finalize = readFileSync(
    ".github/workflows/release-finalize.yml",
    "utf8",
  );
  assert.match(
    finalize,
    /inputs.candidate_id[\s\S]*release-candidate.mjs verify[\s\S]*git tag "v\$VERSION"[\s\S]*gh release create[\s\S]*gh workflow run electron.yml/,
  );
});
