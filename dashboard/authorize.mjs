import { benchReports, trusted } from "./build.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import {
  moviePath,
  limit,
  week,
  permitKey,
} from "../dashboard-worker/evidence.mjs";
import {
  releaseRun,
  readHardwareStatus,
  latestHardwareStatus,
} from "../scripts/hardware/protocol.mjs";

const repo = "cormoran/dya-studio";
function github(path, pages = false) {
  const args = ["api", "repos/" + repo + "/" + path];
  if (pages) args.push("--paginate", "--slurp");
  return JSON.parse(execFileSync("gh", args, { maxBuffer: 16 * 1024 * 1024 }));
}

export function authorize(
  { path, digest, size, permit },
  get = github,
  now = Date.now(),
) {
  assert(typeof path === "string" && moviePath.test(path));
  for (const hex of [digest, permit])
    assert(typeof hex === "string" && /^[a-f0-9]{64}$/.test(hex));
  assert(Number.isSafeInteger(size) && size > 0 && size <= limit);
  const [, , number, sha, request] = path.split("/");
  const [id, attempt] = request.split("-");
  const run = get("actions/runs/" + id + "/attempts/" + attempt);
  assert(
    run.id === Number(id) &&
      run.run_attempt === Number(attempt) &&
      run.conclusion === "success",
  );
  if (number === "bench") {
    const [report] = benchReports([run]);
    assert(
      report && report.sha === sha && path.endsWith("/" + report.key + ".mp4"),
    );
  } else {
    const pr = get("pulls/" + number);
    releaseRun(pr);
    assert(
      pr.number === Number(number) &&
        pr.head.sha === sha &&
        pr.base.ref === "main",
    );
    assert(trusted(run, "hardware-test.yml"));
    const status = latestHardwareStatus(
      get("commits/" + sha + "/statuses?per_page=100", true).flat(),
    );
    assert.equal(
      readHardwareStatus(status, pr, status.state, week, now).request,
      request,
    );
  }
  const expires = Date.parse(run.created_at) + week;
  assert(expires > now && expires <= now + week, "Request expired");
  return {
    key: permitKey(permit),
    ticket: {
      path,
      digest,
      size,
      expires,
      until: Math.min(expires, now + 10 * 60000),
    },
  };
}

if (import.meta.main) {
  const { GITHUB_EVENT_PATH, BUCKET, ACCOUNT, TOKEN } = process.env;
  const event = JSON.parse(readFileSync(GITHUB_EVENT_PATH, "utf8"));
  assert(
    event.repository.full_name === repo &&
      event.sender.id === event.repository.owner.id,
  );
  const { key, ticket } = authorize(JSON.parse(event.inputs.movie));
  assert(
    /^[a-z0-9-]{3,63}$/.test(BUCKET) && /^[a-f0-9]{32}$/.test(ACCOUNT) && TOKEN,
  );
  const response = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/r2/buckets/${BUCKET}/objects/${key}`,
    {
      method: "PUT",
      redirect: "error",
      headers: {
        Authorization: "Bearer " + TOKEN,
        "Content-Type": "application/octet-stream",
      },
      body: JSON.stringify(ticket),
      signal: AbortSignal.timeout(30000),
    },
  );
  assert(response.ok, "Could not issue recording permit");
}
