import assert from "node:assert/strict";
import { validateSuccess } from "./release-checks.mjs";
import {
  actionsBot,
  localLogin,
  app,
  readHardwareStatus,
  validatePending,
  shaPattern,
} from "./protocol.mjs";
import {
  api,
  candidate,
  current,
  event,
  getPr,
  list,
  record,
  publicUser,
  summary,
  verificationPassed,
} from "./github.mjs";

const publish = process.argv[2] === "publish";
const followUp = Boolean(event.workflow_run);
const pr = getPr();
const release = pr.user.login === app;
const input = event.inputs;
assert.equal(pr.base.ref, "main");
if (publish) {
  assert(release && pr.merged && pr.head.sha === event.pull_request.head.sha);
  assert(
    shaPattern.test(pr.merge_commit_sha) &&
      pr.merge_commit_sha === event.pull_request.merge_commit_sha,
  );
} else if (followUp) {
  if (
    !release ||
    pr.state !== "open" ||
    event.workflow_run.head_sha !== pr.head.sha ||
    current(pr)?.state !== "success"
  )
    process.exit(0);
} else {
  assert.equal(process.env.GITHUB_REF, "refs/heads/main");
  assert.equal(event.sender.id, event.repository.owner.id);
  assert.equal(pr.state, "open");
  assert(
    shaPattern.test(input.expected_sha) && pr.head.sha === input.expected_sha,
  );
  assert(["success", "failure", "error", "verify"].includes(input.result));
  const status = current(pr);
  if (input.result !== "verify") {
    validatePending(status, pr, input.request);
    if (input.result === "success") validateSuccess(input, release);
    const attribution = input.local_user
      ? " local:@" + publicUser(localLogin(input.local_user))
      : "";
    record(pr, input.result, status.description + attribution);
  }
  if (!release || input.result === "failure" || input.result === "error") {
    summary("Result recorded. No automated review requested.");
    process.exit(0);
  }
}

const { base, tree } = candidate(pr);
const status = current(pr);
const { request, profile } = readHardwareStatus(
  status,
  pr,
  "success",
  7 * 86400_000,
);
assert(
  ["quick", "standard", "full"].includes(profile),
  "Invalid release test profile",
);
const marker = `Verified release ${pr.head.sha} · ${request} · ${profile}`;
const hasApproval = () =>
  list(`pulls/${pr.number}/reviews?per_page=100`)
    .flat()
    .some(
      (review) =>
        review.user?.login === actionsBot &&
        review.state === "APPROVED" &&
        review.commit_id === pr.head.sha &&
        review.body === marker,
    );
if (publish) {
  const merged = api("commits/" + pr.merge_commit_sha);
  assert.equal(
    merged.commit.tree.sha,
    tree,
    "Merged tree differs from tested candidate",
  );
  assert.equal(merged.parents[0].sha, base, "Release base changed");
  assert(verificationPassed(pr), "Required verification did not pass");
  assert(hasApproval(), "No matching approval");
  summary(marker);
} else {
  if (!followUp) assert.equal(input.request, request);
  assert.equal(api("commits/main").sha, base, "Release base changed");
  if (!verificationPassed(pr)) {
    summary("Waiting for all required checks to pass on this revision.");
    process.exit(0);
  }
  const reviewed = getPr();
  assert(
    reviewed.state === "open" && reviewed.head.sha === pr.head.sha,
    "Release PR changed",
  );
  assert.equal(current(pr).id, status.id);
  if (hasApproval()) process.exit(0);
  api(`pulls/${pr.number}/reviews`, {
    commit_id: pr.head.sha,
    event: "APPROVE",
    body: marker,
  });
  summary(marker);
}
