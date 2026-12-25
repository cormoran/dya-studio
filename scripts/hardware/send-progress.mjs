// For the trusted dispatcher, outside the device sandbox. Pass only a previously
// authenticated release request. Never forward its raw body or local evidence.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { milestones } from "./progress.mjs";
import { shaPattern } from "./protocol.mjs";

export function dispatchArgs(request, milestone, now = new Date()) {
  assert(
    request.kind === "dya-hardware-test" &&
      request.release === true &&
      request.external === false,
  );
  assert(request.repository === "cormoran/dya-studio");
  assert(Number.isSafeInteger(request.pr) && request.pr > 0);
  assert(typeof request.sha === "string" && shaPattern.test(request.sha));
  assert(
    typeof request.request_id === "string" &&
      /^[1-9]\d*-[1-9]\d*$/.test(request.request_id),
  );
  assert(milestones.has(milestone));
  return [
    "workflow",
    "run",
    "hardware-progress.yml",
    "--repo",
    request.repository,
    "--ref",
    "main",
    "-f",
    "pr=" + request.pr,
    "-f",
    "expected_sha=" + request.sha,
    "-f",
    "request=" + request.request_id,
    "-f",
    "milestone=" + milestone,
    "-f",
    "observed_at=" + now.toISOString(),
  ];
}

if (import.meta.main) {
  try {
    const args = dispatchArgs(
      JSON.parse(readFileSync(0, "utf8")),
      process.argv[2],
    );
    execFileSync("gh", args, { timeout: 15000, stdio: "ignore" });
  } catch {
    console.error(
      "Hardware progress was not confirmed. Check the trusted request and dispatcher.",
    );
    process.exitCode = 1;
  }
}
