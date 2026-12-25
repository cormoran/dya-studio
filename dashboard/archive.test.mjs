import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { archive } from "./archive.mjs";

test("archive only the sanitized main report without legacy videos", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "archive-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = {
    DEMO_RUN: "42",
    DEMO_ATTEMPT: "1",
    ACCOUNT: "a".repeat(32),
    TOKEN: "test",
    BUCKET: "test",
  };
  const expires = Date.now() + 60000;
  const dir = "media/" + Math.floor(expires / 1000);
  const video = dir + "/42-1-clip-0.webm";
  const demo = {
    run: { id: 42, attempt: 1, branch: "main" },
    expires: new Date(expires).toISOString(),
    entries: [{ video }, { video: null }],
  };
  const save = () =>
    writeFileSync(join(root, "data.json"), JSON.stringify({ demo }));
  save();
  mkdirSync(join(root, dir), { recursive: true });
  writeFileSync(join(root, video), "video");
  const keys = [];
  const send = async (url, opts) => {
    assert.equal(opts.redirect, "error");
    assert(!opts.body.includes("video"));
    keys.push(url.split("/objects/")[1]);
    return new Response();
  };
  assert.equal(await archive(root, { ...env, DEMO_RUN: "41" }, send), 0);
  assert.equal(await archive(root, env, send), 1);
  assert.deepEqual(keys, ["demo/42/1/report.json"]);
  await assert.rejects(
    archive(root, env, async () => new Response(null, { status: 403 })),
    /HTTP 403/,
  );
  demo.entries[0].video = "../secret";
  save();
  assert.equal(await archive(root, env, send), 1);
  demo.run.branch = "other";
  save();
  await assert.rejects(archive(root, env, send));
  assert.equal(keys.length, 2);
});
