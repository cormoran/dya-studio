// Run periodically on the owner workstation. The trusted recorder publishes a
// directory by atomic rename after closing all sessions for a scenario.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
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
const ssh = [
  "ssh",
  "-oBatchMode=yes",
  "-oStrictHostKeyChecking=yes",
  "-oConnectTimeout=10",
  "-oForwardAgent=no",
];

export function source(host, folder) {
  assert(/^[a-zA-Z0-9][a-zA-Z0-9.-]*$/.test(host));
  assert(
    /^[a-zA-Z0-9_.-]+(\/[a-zA-Z0-9_.-]+)*$/.test(folder) &&
      !folder.split("/").some((p) => p === "." || p === "..") &&
      !folder.startsWith("-"),
  );
  return {
    list: () =>
      execFileSync(
        "ssh",
        [
          ...ssh.slice(1),
          host,
          `find ./${folder} -mindepth 1 -maxdepth 1 -type d -mtime -7 -printf '%f\\n'`,
        ],
        { encoding: "utf8", timeout: 30000 },
      )
        .split("\n")
        .filter((name) => job.test(name)),
    pull(name, dir) {
      assert(job.test(name));
      execFileSync(
        "rsync",
        [
          "-r",
          "--timeout=60",
          "--max-size=512m",
          "--include=/manifest.json",
          "--include=/*.webm",
          "--exclude=*",
          "-e",
          ssh.join(" "),
          host + ":" + folder + "/" + name + "/",
          dir + "/",
        ],
        { timeout: 600000 },
      );
    },
  };
}

export async function collect(remote, state, send = publish, encode = prepare) {
  mkdirSync(state, { recursive: true, mode: 0o700 });
  let failed = 0;
  for (const name of remote.list()) {
    assert(job.test(name));
    const receipt = join(state, name + ".json");
    if (existsSync(receipt)) continue;
    const retry = join(state, name + ".retry");
    if (existsSync(retry) && Number(readFileSync(retry, "utf8")) > Date.now())
      continue;
    const tmp = mkdtempSync(join(state, "collect-"));
    try {
      remote.pull(name, tmp);
      const file = join(tmp, "manifest.json");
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
  const [host, folder, state] = process.argv.slice(2);
  assert(
    host && folder && state,
    "collect.mjs SSH_HOST REMOTE_OUTBOX LOCAL_STATE",
  );
  if (await collect(source(host, folder), resolve(state))) process.exitCode = 1;
}
