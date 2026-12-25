import assert from "node:assert/strict";
import { api, event } from "./hardware/github.mjs";
import {
  actionsBot,
  checkReleaseSource,
  shaPattern,
} from "./hardware/protocol.mjs";

// The hardware path also checks the dispatch owner, tests and approval.
const pr = event.pull_request;
assert.equal(pr.user.login, actionsBot);
const [, id] = /^release\/run-([1-9]\d*)$/.exec(pr.head.ref) ?? [];
assert(id && shaPattern.test(pr.head.sha));
checkReleaseSource(
  pr,
  api("actions/runs/" + id),
  api("commits/" + pr.head.sha),
);
