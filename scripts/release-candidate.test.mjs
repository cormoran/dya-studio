import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { verify, bundle } from "./release-candidate.mjs";

const candidate = {
  id: "abcd1234-1234-1234-1234-123456789012",
  version: "2026.12.25.1",
  sha: "a".repeat(40),
  pr: "384",
};
const pr = {
  merged: true,
  merge_commit_sha: candidate.sha,
  title: "chore(release): " + candidate.version,
  base: { ref: "main" },
  head: { ref: "release/run-123", repo: { full_name: "cormoran/dya-studio" } },
  user: { login: "github-actions[bot]" },
};

test("bind the live candidate to the original release PR and commit", () => {
  for (const login of ["github-actions[bot]", "dya-studio-release[bot]"]) {
    assert.deepEqual(
      verify(candidate, candidate.id, { ...pr, user: { login } }),
      { sha: candidate.sha, version: candidate.version, branch: pr.head.ref },
    );
  }
  assert.throws(() => verify(candidate, "old", pr));
  for (const changes of [
    { merged: false },
    { merge_commit_sha: "b".repeat(40) },
    { title: "another version" },
    { base: { ref: "dev" } },
    { head: { ...pr.head, ref: "main" } },
    { head: { ...pr.head, repo: { full_name: "fork/site" } } },
    { user: { login: "other" } },
  ]) {
    assert.throws(() => verify(candidate, candidate.id, { ...pr, ...changes }));
  }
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
  const finalize = readFileSync(
    ".github/workflows/release-finalize.yml",
    "utf8",
  );
  assert.match(
    finalize,
    /inputs.candidate_id[\s\S]*release-candidate.mjs verify[\s\S]*git tag "v\$VERSION"[\s\S]*gh release create[\s\S]*gh workflow run electron.yml/,
  );
});
