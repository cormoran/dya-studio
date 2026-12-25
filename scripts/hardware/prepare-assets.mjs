// Read-only GitHub preflight for a trusted workstation. Never extract, execute
// or flash an artifact here. Device authorization stays with the private runner.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { createHash, randomUUID } from "node:crypto";
import {
  mkdir,
  readFile,
  writeFile,
  lstat,
  mkdtemp,
  link,
  unlink,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

const runFile = promisify(execFile);
const studio = "cormoran/dya-studio";
const firmware = "cormoran/zmk-keyboard-dya2";
const fixtureRevision = "56f0f28eb6e34415c59df8da82c7146ce5a4bfb0";
const fixtureRun = 51761120015;
const fixtures = [
  [
    "usb",
    "dya2-studio-test-xiao-ble",
    17838472850,
    "2bc6c4f80c5a8f99d26981daa562aa2d974c321f6b8fe46aea341f7ab14bb039",
  ],
  [
    "ble",
    "dya2-studio-ble-only",
    17839700172,
    "03e8a40d28a7a6fceec13d313d983a6593eaa1e888253f3d6826b0679755c3d0",
  ],
];
const baselineHash =
  "cf5c269b99a8ba9dc2ff1cdd37dd273668104907b02f68a5572c183724e962d9";
const limit = 32 * 1024 * 1024;
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function github(repo, path) {
  const { stdout } = await runFile(
    "gh",
    [
      "api",
      "--hostname",
      "github.com",
      "--method",
      "GET",
      `repos/${repo}/${path}`,
    ],
    { encoding: "buffer", maxBuffer: limit, timeout: 60000 },
  );
  return path.endsWith("/zip") ? stdout : JSON.parse(stdout);
}

function validRun(run, repo, sha, path) {
  assert(Number.isSafeInteger(run.id) && run.id > 0);
  assert.equal(run.repository.full_name, repo);
  assert.equal(run.head_repository.id, run.repository.id);
  assert.equal(run.head_sha, sha);
  assert.equal(run.event, "pull_request");
  assert.equal(run.path, `.github/workflows/${path}.yml`);
  assert.equal(
    run.conclusion,
    "success",
    "Build incomplete or failed; retry after CI",
  );
  // GitHub's artifact listing spans attempts. Never guess which rerun produced a ZIP.
  assert.equal(run.run_attempt, 1, "Review rerun artifacts separately");
}

export function validateArchive(item, run, name) {
  const source = item.workflow_run;
  assert.equal(item.name, name);
  assert.equal(source.id, run.id);
  assert.equal(source.head_sha, run.head_sha);
  assert.equal(source.repository_id, run.repository.id);
  assert.equal(source.head_repository_id, run.repository.id);
  assert.equal(source.head_branch, run.head_branch);
  assert(Number.isSafeInteger(item.id) && item.id > 0);
  assert(
    item.expired === false && Date.parse(item.expires_at) > Date.now(),
    "Expired artifact",
  );
  assert(
    Number.isSafeInteger(item.size_in_bytes) &&
      item.size_in_bytes > 0 &&
      item.size_in_bytes <= limit,
  );
  assert.match(item.digest, /^sha256:[a-f0-9]{64}$/);
}

export async function cacheArchive(dir, item, download) {
  assert.match(item.digest, /^sha256:[a-f0-9]{64}$/);
  const digest = item.digest.slice(7);
  const path = join(dir, digest + ".zip");
  const verify = (bytes) => {
    assert.equal(bytes.length, item.size_in_bytes, "Archive size mismatch");
    assert.equal(hash(bytes), digest, "Archive digest mismatch");
  };
  try {
    const stat = await lstat(path);
    assert(
      stat.isFile() && stat.size === item.size_in_bytes,
      "Invalid cache entry",
    );
    verify(await readFile(path));
    return { path, cached: true };
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const bytes = await download();
  verify(bytes);
  const tmp = path + "." + process.pid + "." + randomUUID();
  await writeFile(tmp, bytes, { mode: 0o600, flag: "wx" });
  try {
    await link(tmp, path);
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    verify(await readFile(path));
  } finally {
    await unlink(tmp);
  }
  return { path, cached: false };
}

async function prepare(dir, repo, run, inputs, get) {
  const listing = await get(
    repo,
    `actions/runs/${run.id}/artifacts?per_page=100`,
  );
  assert.equal(
    listing.total_count,
    listing.artifacts.length,
    "Incomplete artifact list",
  );
  return Promise.all(
    inputs.map(async ([role, name, id, digest]) => {
      const matches = listing.artifacts.filter((a) => a.name === name);
      assert.equal(matches.length, 1, `Expected one ${name} archive`);
      const [item] = matches;
      validateArchive(item, run, name);
      if (id) {
        assert.equal(item.id, id);
        assert.equal(item.digest, "sha256:" + digest);
      }
      const file = await cacheArchive(dir, item, () =>
        get(repo, `actions/artifacts/${item.id}/zip`),
      );
      return {
        role,
        repo,
        sha: run.head_sha,
        run: run.id,
        artifact: item.id,
        digest: item.digest,
        ...file,
      };
    }),
  );
}

async function prepareFirmware(dir, get) {
  const run = await get(firmware, `actions/runs/${fixtureRun}`);
  validRun(run, firmware, fixtureRevision, "studio-xiao-test");
  assert.equal(run.id, fixtureRun);
  return prepare(dir, firmware, run, fixtures, get);
}

export async function prepareWeb(dir, pr, sha, get, wait = sleep) {
  assert.match(pr, /^[1-9]\d*$/);
  assert.match(sha, /^[a-f0-9]{40}$/);
  async function current() {
    const p = await get(studio, `pulls/${pr}`);
    assert.equal(p.number, Number(pr));
    assert(
      p.state === "open" &&
        !p.draft &&
        p.base.ref === "main" &&
        p.head.repo.full_name === studio,
    );
    assert.equal(p.user.login, "dya-studio-release[bot]");
    assert.equal(p.head.sha, sha, "Release head changed");
    assert.match(p.head.ref, /^release\/run-[1-9]\d*$/);
    return p.head.ref;
  }
  const branch = await current();
  const query = new URLSearchParams({
    event: "pull_request",
    branch,
    head_sha: sha,
    per_page: "1",
  });
  let run;
  const start = Date.now();
  for (let attempt = 0; attempt <= 20; attempt++) {
    [run] = (
      await get(studio, `actions/workflows/test.yml/runs?${query}`)
    ).workflow_runs;
    if (run?.conclusion != null || run?.status === "completed") break;
    assert(attempt < 20 && Date.now() - start < 300000, "Web CI still pending");
    await wait(15000);
    assert.equal(await current(), branch);
  }
  const webReadyMs = Date.now() - start;
  validRun(run, studio, sha, "test");
  assert.equal(run.head_branch, branch);
  const files = await prepare(dir, studio, run, [["web", "dist"]], get);
  assert.equal(await current(), branch);
  return { files, webReadyMs };
}

export function validateBaseline(bytes) {
  assert.equal(hash(bytes), baselineHash, "Unreviewed USB fixture baseline");
  const bindings = JSON.parse(bytes);
  assert(
    Array.isArray(bindings) &&
      bindings.length === 86 &&
      bindings.every((b) => typeof b === "string"),
  );
}

async function main([cache, ...args]) {
  assert(
    cache && [0, 3].includes(args.length),
    "Usage: prepare-assets.mjs CACHE [PR HEAD_SHA focused-baseline.json]",
  );
  const start = Date.now();
  const dir = resolve(cache);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const stat = await lstat(dir);
  assert(
    stat.isDirectory() && stat.uid === process.getuid() && !(stat.mode & 0o077),
    "Use a private cache directory",
  );
  const [pr, sha, baseline] = args;
  let bytes;
  if (args.length) {
    const info = await lstat(baseline);
    assert(info.isFile() && info.size <= 16384, "Expected small baseline file");
    bytes = await readFile(baseline);
    validateBaseline(bytes);
  }
  const [fw, web] = await Promise.all([
    prepareFirmware(dir, github),
    bytes ? prepareWeb(dir, pr, sha, github) : { files: [] },
  ]);
  const output = await mkdtemp(join(dir, "preflight-"));
  if (bytes) {
    const deployed = join(output, "focused-baseline.json");
    await writeFile(deployed, bytes, { flag: "wx", mode: 0o600 });
    validateBaseline(await readFile(deployed));
  }
  const report = {
    webReadyMs: web.webReadyMs,
    pr,
    sha,
    assets: [...fw, ...web.files],
    baseline: pr ? baselineHash : undefined,
    elapsedMs: Date.now() - start,
    completedAt: new Date().toISOString(),
  };
  await writeFile(
    join(output, "inputs.json"),
    JSON.stringify(report, null, 2) + "\n",
    { flag: "wx", mode: 0o600 },
  );
  console.log(
    output,
    report.elapsedMs + "ms",
    report.assets.filter((a) => a.cached).length + " cached",
  );
}

if (import.meta.main) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    console.error("Preflight failed", error.message.split("\n")[0]);
    process.exitCode = 1;
  }
}
