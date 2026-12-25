import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  prepareWeb,
  validateBaseline,
  cacheArchive,
} from "./prepare-assets.mjs";

const sha = "a".repeat(40);
const branch = "release/run-1";
const repo = { full_name: "cormoran/dya-studio", id: 1 };
const data = Buffer.from("zip");
const digest = "sha256:" + createHash("sha256").update(data).digest("hex");

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), "preflight-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const pr = {
    number: 1,
    state: "open",
    draft: false,
    base: { ref: "main" },
    head: { ref: branch, sha, repo },
    user: { login: "dya-studio-release[bot]" },
  };
  const run = {
    repository: repo,
    head_repository: repo,
    id: 2,
    head_sha: sha,
    head_branch: branch,
    conclusion: "success",
    run_attempt: 1,
    event: "pull_request",
    path: ".github/workflows/test.yml",
  };
  const item = {
    workflow_run: {
      id: 2,
      head_sha: sha,
      head_branch: branch,
      repository_id: 1,
      head_repository_id: 1,
    },
    name: "dist",
    id: 3,
    digest,
    expired: false,
    expires_at: "2100-01-01T00:00:00Z",
    size_in_bytes: data.length,
  };
  const f = {
    dir,
    pr,
    run,
    item,
    downloads: 0,
    waits: 0,
    afterDownload: () => {},
    onWait: () => {},
    items: [item],
  };
  async function get(name, path) {
    assert.equal(name, repo.full_name);
    if (path === "pulls/1") return pr;
    if (path.startsWith("actions/workflows/test.yml/runs?"))
      return { workflow_runs: [run] };
    if (path === "actions/runs/2/artifacts?per_page=100")
      return { total_count: f.items.length, artifacts: f.items };
    assert.equal(path, "actions/artifacts/3/zip");
    f.downloads++;
    f.afterDownload();
    return data;
  }
  f.prepare = () =>
    prepareWeb(dir, "1", sha, get, async () => {
      f.waits++;
      f.onWait();
    });
  return f;
}

test("wait for CI before device use, then revalidate cached inputs", async (t) => {
  const f = await fixture(t);
  f.run.conclusion = null;
  f.onWait = () => {
    f.run.conclusion = "success";
  };
  assert.equal((await f.prepare()).files[0].cached, false);
  assert.equal((await f.prepare()).files[0].cached, true);
  assert.equal(f.waits, 1);
  assert.equal(f.downloads, 1);
  f.item.expired = true;
  await assert.rejects(f.prepare(), /Expired/);
});
test("reject mismatched provenance before download", async (t) => {
  for (const change of [
    (f) => (f.pr.head.sha = "b".repeat(40)),
    (f) => (f.pr.user.login = "other"),
    (f) => (f.run.head_repository = { id: 2 }),
    (f) => (f.run.head_branch = "other"),
    (f) => (f.run.path = "other"),
    (f) => (f.run.run_attempt = 2),
    (f) => (f.run.conclusion = "failure"),
    (f) => (f.item.workflow_run.id = 4),
    (f) => (f.item.workflow_run.head_sha = "b".repeat(40)),
    (f) => (f.item.expires_at = "2020-01-01"),
    (f) => f.items.push(f.item),
    (f) => f.items.pop(),
  ]) {
    const f = await fixture(t);
    change(f);
    await assert.rejects(f.prepare(), assert.AssertionError);
    assert.equal(f.downloads, 0);
  }
});
test("pending CI has a retry limit", async (t) => {
  const f = await fixture(t);
  f.run.conclusion = null;
  await assert.rejects(f.prepare(), /still pending/);
  assert.equal(f.waits, 20);
});
test("head change during transfer invalidates preparation", async (t) => {
  const f = await fixture(t);
  f.afterDownload = () => {
    f.pr.head.sha = "b".repeat(40);
  };
  await assert.rejects(f.prepare(), /head changed/);
});
test("reject corrupt downloads and same-size cache tampering", async (t) => {
  const { dir, item } = await fixture(t);
  const bad = Buffer.from("bad");
  await assert.rejects(
    cacheArchive(dir, item, async () => bad),
    /digest mismatch/,
  );
  const { path } = await cacheArchive(dir, item, async () => data);
  await writeFile(path, bad);
  await assert.rejects(
    cacheArchive(dir, item, async () => data),
    /digest mismatch/,
  );
});
test("86 arbitrary strings cannot substitute for the reviewed baseline", () => {
  assert.throws(
    () => validateBaseline(Buffer.from(JSON.stringify(Array(86).fill("a")))),
    /Unreviewed/,
  );
});
