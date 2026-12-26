import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import worker from "./worker.mjs";
import { permitKey, movieKey, week } from "./evidence.mjs";
import { publish, pathFor } from "../scripts/hardware/movie.mjs";
import { authorize } from "../dashboard/authorize.mjs";

const sha = "a".repeat(40),
  now = Date.parse("2026-12-25T12:00:00Z");
const path = pathFor({ pr: 123, sha, request: "456-1", scenario: "usb" });
const hash = (data) => createHash("sha256").update(data).digest("hex");
const bytes = Buffer.from("0123456789"),
  digest = hash(bytes);
function fixture() {
  const created_at = new Date(now - 3600000).toISOString();
  const pr = {
    number: 123,
    base: { repo: { id: 1 }, ref: "main" },
    head: { repo: { id: 1 }, sha, ref: "release/run-2" },
    user: { login: "dya-studio-release[bot]" },
    title: "chore(release): 2026.12.25.0",
  };
  const run = {
    id: 456,
    run_attempt: 1,
    path: ".github/workflows/hardware-test.yml",
    event: "workflow_dispatch",
    head_branch: "main",
    head_sha: "b".repeat(40),
    head_repository: { full_name: "cormoran/dya-studio" },
    conclusion: "success",
    created_at,
    updated_at: created_at,
    actor: { login: "cormoran" },
  };
  const status = {
    context: "dya/hardware",
    creator: { login: "github-actions[bot]" },
    state: "failure",
    description: "PR#123 456-1 full",
    created_at,
  };
  const get = (route) =>
    ({
      "pulls/123": pr,
      "actions/runs/456/attempts/1": run,
      ["commits/" + sha + "/statuses?per_page=100"]: [[status]],
    })[route];
  const movie = { path, digest, size: bytes.length, permit: "c".repeat(64) };
  return {
    movie,
    run,
    pr,
    status,
    authorize: () => authorize(movie, get, now),
  };
}

test("only an exact trusted request can authorize a scenario, including a failed test", () => {
  const f = fixture();
  assert.equal(
    f.authorize().ticket.expires,
    Date.parse(f.run.created_at) + week,
  );
  for (const mutate of [
    (x) => (x.status.description = "PR#123 456-2 full"),
    (x) => (x.pr.head.sha = "b".repeat(40)),
    (x) => (x.status.creator.login = "other"),
    (x) => (x.run.actor.login = "other"),
    (x) => (x.run.created_at = "2025-10-01"),
    (x) => (x.movie.path += "/../raw"),
    (x) => (x.movie.digest = "x"),
    (x) => (x.movie.size = 1e9),
    (x) => (x.run.run_attempt = 2),
  ]) {
    const item = fixture();
    mutate(item);
    assert.throws(() => item.authorize());
  }
});
test("bench recordings bind the reported main SHA and transport", () => {
  const f = fixture();
  f.run.path = ".github/workflows/ble-report.yml";
  f.run.display_title =
    "BLE.v1 " + sha + " 2026-12-25T07:42:23Z b7da330 notify interrupted true";
  f.movie.path = path.replace("123", "bench").replace("usb", "ble");
  assert.equal(f.authorize().ticket.path, f.movie.path);
  f.movie.path = f.movie.path.replace("ble", "usb");
  assert.throws(() => f.authorize());
});

function storage() {
  const objects = new Map();
  const bucket = {
    head: async (k) => objects.get(k),
    get: async (k, opts) => {
      const file = objects.get(k);
      if (!file || !opts) return file;
      assert.equal(opts.onlyIf.etagMatches, file.etag);
      const r = opts.range;
      return {
        body: r ? file.body.slice(r.offset, r.offset + r.length) : file.body,
      };
    },
    put: async (k, body, opts) => {
      assert.equal(opts.onlyIf.etagDoesNotMatch, "*");
      if (objects.has(k)) return null;
      const b = Buffer.from(await new Response(body).arrayBuffer());
      if (hash(b) !== opts.sha256) throw Error("digest mismatch");
      const file = {
        body: b,
        size: b.length,
        customMetadata: opts.customMetadata,
        uploaded: new Date(),
        etag: "etag",
      };
      objects.set(k, file);
      return file;
    },
  };
  const send = (url, init = {}) => {
    const headers = new Headers(init.headers);
    if (init.body) headers.set("Content-Length", String(init.body.length));
    return worker.fetch(
      new Request(new URL(url, "https://dashboard.test"), { ...init, headers }),
      { EVIDENCE: bucket },
    );
  };
  return { send, objects };
}

test("owner sends a single reviewed file, supports seeking, and expires on all routes", async (t) => {
  const { send, objects } = storage();
  const dir = mkdtempSync(join(tmpdir(), "movie-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, "movie.mp4"), bytes);
  writeFileSync(
    join(dir, "review.json"),
    JSON.stringify({ path, size: bytes.length, digest }),
  );
  let dispatched = 0;
  const issue = (_bin, _args, { input }) => {
    dispatched++;
    const data = JSON.parse(JSON.parse(input).movie);
    const { key, ticket } = authorize(data, routeStub, now);
    function routeStub(route) {
      const f = fixture();
      return route.startsWith("pulls/")
        ? f.pr
        : route.startsWith("actions/")
          ? f.run
          : [[f.status]];
    }
    objects.set(key, {
      json: () => ({
        ...ticket,
        expires: Date.now() + 60000,
        until: Date.now() + 30000,
      }),
    });
  };
  const submit = (d) => publish(dir, d, send, issue, async () => {});
  await assert.rejects(submit("unreviewed"));
  await submit(digest);
  await submit(digest);
  assert.equal(dispatched, 1);
  for (const [range, want, value] of [
    ["0-", 206, "0123456789"],
    ["3-5", 206, "345"],
    ["-3", 206, "789"],
    ["10-", 416, ""],
    ["-0", 416, ""],
    ["1-2,3-4", 200, "0123456789"],
  ]) {
    const r = await send(path, { headers: { Range: "bytes=" + range } });
    assert.equal(r.status, want);
    assert.equal(await r.text(), value);
    assert.equal(r.headers.get("cache-control"), "private, no-store");
  }
  objects.get(movieKey(path)).customMetadata.expires = "1";
  for (const method of ["HEAD", "GET"])
    assert.equal(
      (await send(path, { method, headers: { Range: "bytes=0-1" } })).status,
      410,
    );
});
test("no upload without an exact live permit, no replacement or public ticket", async () => {
  const { send, objects } = storage();
  const secret = "f".repeat(64),
    key = permitKey(hash(secret));
  const grant = {
    path,
    until: Date.now() + 30000,
    expires: Date.now() + 30000,
    size: bytes.length,
    digest,
  };
  const upload = (body = bytes, url = path) =>
    send(url, {
      method: "PUT",
      body,
      headers: {
        Authorization: "Bearer " + secret,
        "content-type": "video/mp4",
      },
    });
  assert.equal((await upload()).status, 403);
  objects.set(key, { json: () => grant });
  assert.equal((await upload(bytes, path.replace("usb", "ble"))).status, 403);
  assert.equal((await upload(bytes.slice(1))).status, 400);
  assert.equal((await upload(Buffer.alloc(bytes.length))).status, 503);
  assert.equal((await send(path)).status, 404);
  assert.equal((await upload()).status, 201);
  assert.equal((await upload()).status, 409);
  grant.until = 0;
  assert.equal((await upload()).status, 403);
  assert.equal((await send("/" + key)).status, 404);
});
