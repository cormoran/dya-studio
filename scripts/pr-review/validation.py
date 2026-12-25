"""Typed receipt verifier for operator-run, isolated VM project validation.

This module never starts a VM. The operator chooses a harness outside the PR
checkout; absent a complete trusted receipt, project validation is unavailable.
"""
import json
from pathlib import Path
import stat

import policy

PRESETS = ("vm-typecheck", "vm-unit")
IDENTITY = ("repository", "pr", "policy_sha", "head_sha", "base_sha", "merge_base_sha")


def verify_receipt(receipt, identity, trusted_harness_sha):
    policy.exact(receipt, ("schema", "identity", "harness_sha", "presets", "isolation"))
    if receipt["schema"] != 1 or receipt["identity"] != identity:
        raise policy.Closed("validation_identity_mismatch")
    policy.sha(trusted_harness_sha)
    if receipt["harness_sha"] != trusted_harness_sha:
        raise policy.Closed("untrusted_harness")
    isolation = receipt["isolation"]
    policy.exact(isolation, ("vm", "network", "mounts", "credentials", "devices", "cpu_limit", "memory_mib", "wall_seconds"))
    if isolation != {"vm": True, "network": "none", "mounts": "none", "credentials": "none",
                     "devices": "none", "cpu_limit": 1, "memory_mib": 2048, "wall_seconds": 1200}:
        raise policy.Closed("isolation_unverified")
    runs = receipt["presets"]
    if not isinstance(runs, list) or len(runs) != 2 or [r.get("id") for r in runs] != list(PRESETS):
        raise policy.Closed("validation_incomplete")
    for run in runs:
        policy.exact(run, ("id", "status", "head_sha", "seconds"))
        if run["status"] != "passed" or run["head_sha"] != identity["head_sha"] or type(run["seconds"]) is not int or not 0 <= run["seconds"] <= 600:
            raise policy.Closed("validation_incomplete")
    return True


def load_receipt(path, identity, trusted_harness_sha):
    p = Path(path)
    info = p.stat()
    if not stat.S_ISREG(info.st_mode) or info.st_mode & 0o077 or info.st_size > 4096:
        raise policy.Closed("invalid_receipt")
    return verify_receipt(json.loads(p.read_text()), identity, trusted_harness_sha)
