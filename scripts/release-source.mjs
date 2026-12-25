import assert from "node:assert/strict";
import { candidate, event } from "./hardware/github.mjs";
import { actionsBot, shaPattern } from "./hardware/protocol.mjs";

// Draft releases share provenance checks but do not require hardware.
const pr = event.pull_request;
assert.equal(pr.user.login, actionsBot);
const [, id] = /^release\/run-([1-9]\d*)$/.exec(pr.head.ref) ?? [];
assert(id && shaPattern.test(pr.head.sha));
candidate(pr, id);
