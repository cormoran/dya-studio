import assert from "node:assert/strict";
import { api, current, list, record } from "./github.mjs";
import { expiredRequest } from "./protocol.mjs";
import { appendFileSync } from "node:fs";

const env = process.env;
assert.equal(env.GITHUB_REF, "refs/heads/main");
assert.equal(env.GITHUB_EVENT_NAME, "schedule");
if (process.argv[2] === "list") {
  const prs = list("pulls?state=open&base=main&per_page=100").flat();
  const expired = prs
    .filter((pr) => expiredRequest(current(pr), pr))
    .map((pr) => pr.number);
  appendFileSync(env.GITHUB_OUTPUT, "prs=" + JSON.stringify(expired) + "\n");
} else {
  assert(/^[1-9]\d*$/.test(env.PR));
  const pr = api("pulls/" + env.PR);
  const status = current(pr);
  if (
    pr.state === "open" &&
    pr.base.ref === "main" &&
    expiredRequest(status, pr)
  )
    record(pr, "error", status.description);
}
