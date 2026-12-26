import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  symlinkSync,
  utimesSync,
  rmSync,
  writeFileSync,
  readdirSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { collect } from "./collect.mjs";
import { pathFor } from "./movie.mjs";

test("collect isolates mismatched folders, defers retries and skips uploaded scenarios", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "recording-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const manifest = {
    pr: 123,
    sha: "a".repeat(40),
    request: "456-1",
    scenario: "ble",
  };
  let uploads = 0;
  const remote = join(dir, "outbox");
  for (const name of ["456-1-ble", "456-1-usb"]) {
    const tmp = join(remote, name);
    mkdirSync(tmp, { recursive: true });
    writeFileSync(join(tmp, "manifest.json"), JSON.stringify(manifest));
  }
  const encode = () => ({ path: pathFor(manifest), digest: "b".repeat(64) });
  const send = async (dir, hash) => {
    uploads++;
    assert.equal(hash, encode().digest);
    return "https://example.com" + encode().path;
  };
  assert.equal(await collect(remote, dir, send, encode), 1);
  assert.deepEqual(readdirSync(dir).sort(), [
    "456-1-ble.json",
    "456-1-usb.retry",
    "outbox",
  ]);
  assert.equal(await collect(remote, dir, send, encode), 0);

  assert.equal(uploads, 1);
});
test("unfinished, expired and symlinked scenarios do not queue", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "recording-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const expired = join(dir, "456-1-usb");
  mkdirSync(expired);
  utimesSync(expired, 0, 0);
  mkdirSync(join(dir, ".partial"));
  symlinkSync(expired, join(dir, "456-1-ble"), "dir");
  assert.equal(await collect(dir, join(dir, "state")), 0);
  assert.deepEqual(readdirSync(join(dir, "state")), []);
});
