// Owner workstation. Nothing is transmitted during prepare. Publish the
// verified, silent output only, never the source manifest or raw captures.
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  lstatSync,
  readFileSync,
  writeFileSync,
  mkdtempSync,
  rmSync,
  mkdirSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { moviePath, limit } from "../../dashboard-worker/evidence.mjs";

const hash = (data) => createHash("sha256").update(data).digest("hex");
const origin = "https://dya-studio-test-dashboard.cormoran707.workers.dev";
export function pathFor({ pr, sha, request, scenario }) {
  const path = `/evidence/${pr}/${sha}/${request}/${scenario}.mp4`;
  assert(
    (Number.isSafeInteger(pr) || pr === "bench") &&
      [sha, request, scenario].every((v) => typeof v === "string") &&
      moviePath.test(path),
  );
  return path;
}
export function prepare(file, output) {
  const manifest = JSON.parse(readFileSync(file, "utf8"));
  const path = pathFor(manifest);
  const { parts } = manifest;
  assert(Array.isArray(parts) && parts.length && parts.length <= 128);
  assert.equal(new Set(parts.map((p) => p.file)).size, parts.length);
  mkdirSync(output, { mode: 0o700 });
  const tmp = mkdtempSync(join(output, "frames-"));
  const ffmpeg = (...args) =>
    execFileSync(
      "ffmpeg",
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-nostdin",
        "-xerror",
        "-abort_on",
        "empty_output",
        "-n",
        ...args,
      ],
      { cwd: tmp, timeout: 900000 },
    );
  try {
    const list = [];
    for (const [i, part] of parts.entries()) {
      assert(
        typeof part.file === "string" &&
          /^[a-zA-Z0-9_-]+\.webm$/.test(part.file),
      );
      const src = join(dirname(file), part.file);
      assert(lstatSync(src).isFile());
      const bytes = readFileSync(src);
      assert.equal(hash(bytes), part.sha256, "Unexpected source digest");
      assert(
        bytes.subarray(0, 4).equals(Buffer.from("1a45dfa3", "hex")),
        "Expected WebM",
      );
      writeFileSync(join(tmp, i + ".webm"), bytes, { flag: "wx", mode: 0o600 });
      // Normalize timestamps, resolution and encoding across browser sessions.
      ffmpeg(
        "-protocol_whitelist",
        "file",
        "-f",
        "matroska",
        "-i",
        i + ".webm",
        "-map",
        "0:v:0",
        "-map_metadata",
        "-1",
        "-map_chapters",
        "-1",
        "-an",
        "-sn",
        "-dn",
        "-vf",
        "setpts=PTS-STARTPTS,fps=24,scale=1440:900:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=1440:900:(ow-iw)/2:(oh-ih)/2,setsar=1",
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-crf",
        "22",
        "-preset",
        "fast",
        "-g",
        "48",
        i + ".mp4",
      );
      list.push("file " + i + ".mp4");
    }
    writeFileSync(join(tmp, "parts.txt"), list.join("\n") + "\n");
    const movie = resolve(output, "movie.mp4");
    ffmpeg(
      "-f",
      "concat",
      "-safe",
      "1",
      "-i",
      "parts.txt",
      "-map",
      "0:v:0",
      "-c",
      "copy",
      "-map_metadata",
      "-1",
      "-movflags",
      "+faststart",
      movie,
    );
    const size = lstatSync(movie).size;
    assert(
      size > 0 && size <= limit,
      "Video exceeds 90 MiB; reduce bitrate without splitting the scenario",
    );
    const report = { path, digest: hash(readFileSync(movie)), size };
    writeFileSync(join(output, "review.json"), JSON.stringify(report) + "\n", {
      flag: "wx",
      mode: 0o600,
    });
    return report;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

export async function publish(
  dir,
  expectedDigest,
  send = fetch,
  run = execFileSync,
  wait = sleep,
) {
  const { path, digest, size } = JSON.parse(
    readFileSync(join(dir, "review.json"), "utf8"),
  );
  assert(typeof path === "string" && moviePath.test(path));
  const bytes = readFileSync(join(dir, "movie.mp4"));
  assert(
    bytes.length === size &&
      size > 0 &&
      size <= limit &&
      digest === expectedDigest &&
      hash(bytes) === digest,
    "Movie digest or size changed",
  );
  const url = origin + path;
  const head = () =>
    send(url, {
      method: "HEAD",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
  const existing = await head();
  if (existing.ok) {
    assert.equal(Number(existing.headers.get("content-length")), size);
    assert.equal(
      existing.headers.get("X-Evidence-SHA256"),
      digest,
      "Already published a different movie",
    );
    return url;
  }
  assert.equal(existing.status, 404, "Check the dashboard deployment");
  const secret = randomBytes(32).toString("hex");
  const headers = { Authorization: "Bearer " + secret };
  const movie = JSON.stringify({ path, size, digest, permit: hash(secret) });
  run(
    "gh",
    [
      "workflow",
      "run",
      "hardware-evidence.yml",
      "--ref",
      "main",
      "--repo",
      "cormoran/dya-studio",
      "--json",
    ],
    { input: JSON.stringify({ movie }), timeout: 30000 },
  );
  for (let attempt = 0; attempt < 60; attempt++) {
    await wait(5000);
    const ticket = await send(url, {
      method: "HEAD",
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
    if (ticket.status === 403) continue;
    assert.equal(ticket.status, 204);
    const upload = await send(url, {
      method: "PUT",
      body: bytes,
      headers: { ...headers, "Content-Type": "video/mp4" },
      redirect: "error",
      signal: AbortSignal.timeout(180000),
    });
    assert.equal(upload.status, 201, "Upload not confirmed");
    const saved = await head();
    assert(
      saved.ok &&
        saved.headers.get("X-Evidence-SHA256") === digest &&
        Number(saved.headers.get("content-length")) === size,
    );
    return url;
  }
  throw Error(
    "No permit received. Check Authorize hardware recording in Actions.",
  );
}
if (import.meta.main) {
  const [mode, file, arg] = process.argv.slice(2);
  assert(
    file && arg && ["prepare", "publish"].includes(mode),
    "prepare MANIFEST NEW_DIR | publish DIR EXPECTED_SHA256",
  );
  console.log(
    mode === "prepare" ? prepare(file, arg) : await publish(file, arg),
  );
}
