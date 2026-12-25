"""Validate bounded receipts produced by the trusted host VM runner."""
import json
from pathlib import Path
import re
import stat

import policy

PRESETS = ("vm-typecheck", "vm-unit")
IDENTITY = ("repository", "pr", "policy_sha", "head_sha", "base_sha", "merge_base_sha")
HEX64 = re.compile(r"[0-9a-f]{64}\Z")
RUN_ID = re.compile(r"[0-9a-f]{24}\Z")
ISOLATION = {"vm": True, "network": "none", "mounts": "none", "credentials": "none",
             "devices": "none", "cpu_limit": 1, "memory_mib": 2048, "wall_seconds": 1200}


def require(condition, code):
    if not condition:
        raise policy.Closed(code)


def verify_receipt(receipt, identity, trusted_harness_sha, image_fingerprint=None,
                   bundle_sha256=None):
    policy.exact(identity, IDENTITY)
    policy.exact(receipt, ("schema", "producer", "run_id", "identity", "harness_sha",
                           "image_fingerprint", "bundle_sha256", "source_archive_sha256",
                           "isolation", "presets"))
    require(receipt["schema"] == 2 and receipt["producer"] == "vm_runner_v1"
            and RUN_ID.fullmatch(receipt["run_id"]) is not None, "invalid_receipt")
    require(receipt["identity"] == identity, "validation_identity_mismatch")
    for key in ("harness_sha", "image_fingerprint", "bundle_sha256", "source_archive_sha256"):
        require(isinstance(receipt[key], str) and HEX64.fullmatch(receipt[key]),
                "invalid_receipt")
    require(receipt["harness_sha"] == trusted_harness_sha, "untrusted_harness")
    if image_fingerprint is not None:
        require(receipt["image_fingerprint"] == image_fingerprint, "untrusted_image")
    if bundle_sha256 is not None:
        require(receipt["bundle_sha256"] == bundle_sha256, "untrusted_bundle")
    require(receipt["isolation"] == ISOLATION, "isolation_unverified")
    runs = receipt["presets"]
    require(isinstance(runs, list) and len(runs) == 2
            and [r.get("id") for r in runs] == list(PRESETS), "validation_incomplete")
    for run in runs:
        policy.exact(run, ("id", "status", "head_sha", "seconds", "exit_code",
                           "output_sha256", "output_bytes"))
        require(run["status"] == "passed" and run["exit_code"] == 0
                and run["head_sha"] == identity["head_sha"]
                and type(run["seconds"]) is int and 0 <= run["seconds"] <= 600
                and type(run["output_bytes"]) is int and 0 <= run["output_bytes"] < 65536
                and isinstance(run["output_sha256"], str)
                and HEX64.fullmatch(run["output_sha256"]) is not None,
                "validation_incomplete")
    return True


def load_receipt(path, identity, trusted_harness_sha, image_fingerprint=None,
                 bundle_sha256=None):
    p = Path(path)
    info = p.stat()
    require(stat.S_ISREG(info.st_mode) and info.st_mode & 0o077 == 0
            and info.st_size <= 4096, "invalid_receipt")
    return verify_receipt(json.loads(p.read_text()), identity, trusted_harness_sha,
                          image_fingerprint, bundle_sha256)
