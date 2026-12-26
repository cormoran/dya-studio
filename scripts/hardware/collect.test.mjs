import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { collect, source } from "./collect.mjs";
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
  let copies = 0,
    uploads = 0;
  const remote = {
    list: () => ["456-1-usb", "456-1-ble"],
    pull(name, tmp) {
      copies++;
      writeFileSync(join(tmp, "manifest.json"), JSON.stringify(manifest));
    },
  };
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
  ]);
  assert.equal(await collect(remote, dir, send, encode), 0);
  assert.equal(copies, 2);
  assert.equal(uploads, 1);
});
test("source only accepts a host alias, relative folder and request-scoped name", () => {
  assert.throws(() => source("-V", "videos"));
  assert.throws(() => source("bench", "../private"));
  assert.throws(() => source("bench", "videos").pull("../other", "."));
});
