// Owner workstation only. The private handoff is evidence to review, never a trigger.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import {
  actionsBot,
  latestHardwareStatus,
  readHardwareStatus,
  releaseRun,
  shaPattern,
  validatePending,
} from "./protocol.mjs";

const repo = "cormoran/dya-studio";
const owner = "cormoran";
const checks = ["usb", "ble", "split", "restored"];
const workflow = "hardware-result.yml";

function github(path, body, paginate = false) {
  const args = ["api", "--hostname", "github.com", path];
  if (paginate) args.push("--paginate", "--slurp");
  if (body) args.push("--method", "POST", "--input", "-");
  const raw = execFileSync("gh", args, {
    input: body ? JSON.stringify(body) : undefined,
    encoding: "utf8",
    timeout: 30000,
    maxBuffer: 16 * 1024 * 1024,
    stdio: ["pipe", "pipe", "pipe"],
  });
  return raw ? JSON.parse(raw) : null;
}

export async function ownerResult(report, mode, api = github, sleep = wait) {
  assert(["submit", "check"].includes(mode), "Use check or submit");
  const { pr, sha, request, profile, result } = report;
  assert.deepEqual(
    Object.keys(report).sort(),
    ["pr", "sha", "request", "profile", "result", ...checks].sort(),
  );
  assert(Number.isSafeInteger(pr) && pr > 0);
  assert(typeof sha === "string" && shaPattern.test(sha));
  assert(typeof request === "string" && /^[1-9]\d*-[1-9]\d*$/.test(request));
  assert(["quick", "standard", "full"].includes(profile));
  assert(["success", "failure", "error"].includes(result));
  for (const key of checks) {
    assert(typeof report[key] === "boolean");
    if (result === "success")
      assert(report[key], "Missing confirmation: " + key);
  }
  const get = (path, body, paginate) =>
    api("repos/" + repo + "/" + path, body, paginate);
  const list = (path) => get(path + "?per_page=100", undefined, true).flat();
  function current() {
    const pull = get("pulls/" + pr);
    releaseRun(pull);
    assert(
      pull.number === pr &&
        pull.state === "open" &&
        !pull.draft &&
        pull.base.ref === "main" &&
        pull.head.sha === sha,
      "Release changed",
    );
    const status = latestHardwareStatus(list("commits/" + sha + "/statuses"));
    assert(status, "No hardware status");
    const match = readHardwareStatus(status, pull, status.state, Infinity);
    assert(
      match.request === request && match.profile === profile,
      "Different request or profile",
    );
    if (status.state === "pending") validatePending(status, pull, request);
    else assert.equal(status.state, result, "Conflicting result");
    return status;
  }

  function requireReleaseChecks(ref) {
    // Legacy results have the same status text. Check the reviewed four-check
    // module on the actual result run, even when recovering an old receipt.
    const module = get(
      "contents/scripts/hardware/release-checks.mjs?ref=" + ref,
    );
    assert.equal(
      module.sha,
      "626e7548b32ffd8c14b550733a00b0ff146d2f6d",
      "Unknown release checks; review before use",
    );
  }
  let status = current();
  if (mode === "submit" && status.state === "pending") {
    assert.equal(api("user").login, owner, "Owner account required");
    const inputs = { pr: String(pr), expected_sha: sha, request, result };
    // A success always requires the four-input workflow. Never fall back
    // to the legacy restored-only contract if main has not migrated yet.
    if (result === "success") {
      requireReleaseChecks("main");
      for (const key of checks) inputs[key] = "true";
    }
    get("actions/workflows/" + workflow + "/dispatches", {
      ref: "main",
      inputs,
    });
  }
  for (let attempt = 0; attempt <= 30; attempt++) {
    if (status.state !== "pending") {
      const id =
        /^https:\/\/github\.com\/cormoran\/dya-studio\/actions\/runs\/([1-9]\d*)$/.exec(
          status.target_url,
        )?.[1];
      assert(
        id && Number.isSafeInteger(status.id) && status.id > 0,
        "Invalid result link",
      );
      const run = get("actions/runs/" + id);
      assert(
        Number.isSafeInteger(run.id) &&
          String(run.id) === id &&
          run.path === ".github/workflows/" + workflow &&
          run.event === "workflow_dispatch" &&
          run.head_branch === "main" &&
          run.actor.login === owner &&
          run.triggering_actor.login === owner,
        "Not an owner result run",
      );
      if (run.status === "completed") {
        assert.equal(
          run.conclusion,
          "success",
          "Status written but workflow failed; inspect before retry",
        );
        if (result === "success") {
          assert(shaPattern.test(run.head_sha));
          requireReleaseChecks(run.head_sha);
        }
        const marker = `Verified release ${sha} · ${request} · ${profile}`;
        const approved =
          result === "success" &&
          list("pulls/" + pr + "/reviews").some(
            (r) =>
              r.state === "APPROVED" &&
              r.user?.login === actionsBot &&
              r.commit_id === sha &&
              r.body === marker,
          );
        assert.equal(
          current().id,
          status.id,
          "Status changed during verification",
        );
        return {
          pr,
          sha,
          request,
          profile,
          result,
          status_id: status.id,
          run_id: run.id,
          approved,
        };
      }
    }
    if (mode === "check" || attempt === 30) break;
    await sleep(10000);
    status = current();
  }
  throw Error(
    "Result unconfirmed. Inspect Actions and use check; do not automatically resubmit.",
  );
}

if (import.meta.main) {
  try {
    const receipt = await ownerResult(
      JSON.parse(readFileSync(0, "utf8")),
      process.argv[2],
    );
    console.log(JSON.stringify(receipt));
  } catch (error) {
    console.error(
      error.code === "ERR_ASSERTION" || error.constructor === Error
        ? error.message.split("\n")[0]
        : "Result unconfirmed; inspect Actions and check before retry.",
    );
    process.exitCode = 1;
  }
}
