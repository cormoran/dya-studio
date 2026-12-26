// Run periodically on the trusted host. The trusted recorder publishes a
// directory by atomic rename after closing all sessions for a scenario.
import assert from "node:assert/strict";

import {
  existsSync,
  readdirSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { prepare, publish, pathFor } from "./movie.mjs";

const job = /^[1-9]\d{0,14}-[1-9]\d{0,5}-(usb|ble|split)$/;
export async function collect(folder, state, send = publish, encode = prepare) {
  mkdirSync(state, { recursive: true, mode: 0o700 });
  let failed = 0;
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const name = entry.name;
    if (!entry.isDirectory() || !job.test(name)) continue;
    const source = join(folder, name);
    if (Date.now() - lstatSync(source).mtimeMs >= 7 * 86400000) continue;
    const receipt = join(state, name + ".json");
    if (existsSync(receipt)) continue;
    const retry = join(state, name + ".retry");
    if (existsSync(retry) && Number(readFileSync(retry, "utf8")) > Date.now())
      continue;
    const tmp = mkdtempSync(join(state, "collect-"));
    try {
      const file = join(source, "manifest.json");
      assert(lstatSync(file).isFile());
      const manifest = JSON.parse(readFileSync(file, "utf8"));
      const path = pathFor(manifest);
      assert.equal(name, manifest.request + "-" + manifest.scenario);
      const output = join(tmp, "encoded");
      const report = encode(file, output);
      assert.equal(report.path, path);
      const url = await send(output, report.digest);
      writeFileSync(
        join(tmp, "receipt"),
        JSON.stringify({ ...report, url }) + "\n",
        { mode: 0o600 },
      );
      renameSync(join(tmp, "receipt"), receipt);
      rmSync(retry, { force: true });
      console.log(name, "published", url);
    } catch (error) {
      failed++;
      console.error(name, "not published", error.message);
      writeFileSync(retry, String(Date.now() + 15 * 60_000), { mode: 0o600 });
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }
  return failed;
}
if (import.meta.main) {
  const [folder, state] = process.argv.slice(2);
  assert(
    folder && state && process.argv.length === 4,
    "collect.mjs OUTBOX STATE",
  );
  if (await collect(resolve(folder), resolve(state))) process.exitCode = 1;
}
