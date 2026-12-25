import assert from "node:assert/strict";
import { api, current, event, getPr, list, repo } from "./github.mjs";
import { app } from "./protocol.mjs";
import { progress } from "./progress.mjs";

assert.equal(repo, "cormoran/dya-studio");
assert.equal(process.env.GITHUB_REF, "refs/heads/main");
const input = event.inputs;
let prs;
if (event.workflow_run) {
  // Dispatch runs have no associated pull_requests. Reconcile from live
  // statuses, including expiry runs, without trusting upstream artifacts.
  assert(!input);
  prs = list("pulls?state=open&base=main&per_page=100")
    .flat()
    .filter((p) => p.user.login === app);
} else {
  assert(input && event.sender.id === event.repository.owner.id);
  prs = [getPr()];
}
for (const pr of prs) {
  const status = current(pr);
  if (
    !input &&
    (!status || !status.description?.startsWith(`PR#${pr.number} `))
  )
    continue;
  const comments = list(`issues/${pr.number}/comments?per_page=100`).flat();
  const update = progress({
    pr,
    status,
    comments,
    input,
    number: Number(process.env.GITHUB_RUN_NUMBER),
  });
  if (!update) continue;
  const fresh = api("pulls/" + pr.number);
  assert(
    fresh.state === "open" &&
      fresh.head.sha === pr.head.sha &&
      current(fresh)?.id === status.id,
    "Hardware request changed",
  );
  api(...update);
}
