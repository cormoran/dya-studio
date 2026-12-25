#!/usr/bin/env python3
"""Operator-only offline fixture route; prints only a bounded private receipt."""
import argparse
import json
import os
from pathlib import Path
import sys

import pilot
import reviewer


def make_receipt(fixture, policy_sha, provider_url, provider_kind, state_dir):
    if not isinstance(fixture, dict) or set(fixture) != {"fixture_id", "snapshot"} or fixture["fixture_id"] != "trusted-inert-v1":
        raise pilot.Closed("not_inert_fixture")
    snapshot = fixture["snapshot"]
    policy = pilot.load_policy(policy_sha)
    bound = pilot.materialize(snapshot, pilot.REPO, 362, policy)
    signal = reviewer.review(bound["files"], policy, provider_url, provider_kind)
    reviewed = {**snapshot, "review_complete": True, "review_signal": signal}
    result = pilot.plan(pilot.REPO, 362, policy_sha, reviewed, state_dir)
    return {"schema": 1, "source": "offline-inert-fixture", "reviewer": "fake-provider" if provider_kind == "fake" else "local-model-unqualified", "controller": result, "vm_fixture": {"preset": "vm-inert-fixture", "status": "not-run"}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--fixture", type=Path, required=True)
    parser.add_argument("--policy-sha", required=True)
    parser.add_argument("--provider-url", required=True)
    parser.add_argument("--provider-kind", choices=["fake", "openai-local"], required=True)
    parser.add_argument("--state-dir", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--operator-ack-inert-fixture", action="store_true")
    args = parser.parse_args()
    try:
        if not args.operator_ack_inert_fixture:
            raise pilot.Closed("operator_ack_required")
        receipt = make_receipt(json.loads(args.fixture.read_text()), pilot.sha(args.policy_sha), args.provider_url, args.provider_kind, args.state_dir)
        raw = json.dumps(receipt, sort_keys=True, separators=(",", ":"))
        if len(raw.encode()) > 4096:
            raise pilot.Closed("receipt_over_limit")
        fd = os.open(args.output, os.O_CREAT | os.O_EXCL | os.O_WRONLY | os.O_NOFOLLOW, 0o600)
        with os.fdopen(fd, "w") as out:
            out.write(raw + "\n")
        print(raw)
        return 0
    except pilot.Closed as error:
        print(json.dumps({"schema": 1, "decision": "defer", "reason": error.code}, sort_keys=True))
        return 2
    except (OSError, ValueError, TypeError):
        print(json.dumps({"schema": 1, "decision": "defer", "reason": "input_unavailable"}, sort_keys=True))
        return 2

if __name__ == "__main__":
    sys.exit(main())
