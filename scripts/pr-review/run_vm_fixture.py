#!/usr/bin/env python3
"""Explicit operator-only harmless VM fixture; never executes PR or model commands."""
import argparse
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys
import time

import pilot

IMAGE = "59d9b396f6955810e46a9f02983ca467d14c71f522999a132ca830eb50c6b7c2"
GUEST = "import json,os; p=('/root/.ssh/id_ed25519','/root/.ssh/id_rsa','/home/ubuntu/.ssh/id_ed25519','/home/ubuntu/.ssh/id_rsa'); print(json.dumps({'value':6*7,'interfaces':sorted(os.listdir('/sys/class/net')),'credential_paths_absent':all(not os.path.exists(x) for x in p)}))"

class FixtureError(Exception):
    def __init__(self, code):
        self.code = code


def lxc(*args, timeout=30):
    try:
        result = subprocess.run(["lxc", *args], capture_output=True, text=True, timeout=timeout, check=False)
    except (OSError, subprocess.TimeoutExpired):
        raise FixtureError("lxd_unavailable") from None
    if result.returncode:
        raise FixtureError("lxd_operation_failed")
    return result.stdout


def validate_receipt(value):
    try:
        if value["schema"] != 1 or value["source"] != "offline-inert-fixture" or value["reviewer"] not in ("fake-provider", "local-model-unqualified"):
            raise ValueError()
        controller = value["controller"]
        if controller["repository"] != pilot.REPO or controller["pr"] != 362 or controller["decision"] != "validation-candidate" or controller["approval_enabled"] is not False or controller["publish_enabled"] is not False:
            raise ValueError()
        dispatch = controller["dispatch"]
        if set(dispatch) != {"repository", "pr", "policy_sha", "head_sha", "base_sha", "merge_base_sha", "presets", "executor", "max_seconds_per_preset", "network", "credentials"} or dispatch["executor"] != "disabled" or dispatch["network"] != "none" or dispatch["credentials"] != "none" or dispatch["max_seconds_per_preset"] != 600 or dispatch["presets"] != ["vm-typecheck", "vm-unit"] or value["vm_fixture"] != {"preset": "vm-inert-fixture", "status": "not-run"}:
            raise ValueError()
        local_policy = json.loads((Path(__file__).parents[2] / ".github/pr-review.yml").read_text())
        if local_policy["presets"].get("vm-inert-fixture") != {"kind": "operator-fixture", "timeout_seconds": 5}:
            raise ValueError()
        identity = {key: controller[key] for key in ("repository", "pr", "policy_sha", "head_sha", "base_sha", "merge_base_sha")}
        for key in ("policy_sha", "head_sha", "base_sha", "merge_base_sha"):
            pilot.sha(identity[key])
        if any(controller["dispatch"][key] != identity[key] for key in identity):
            raise ValueError()
        return {"schema": 1, "source": "offline-inert-fixture", "reviewer": value["reviewer"], "identity": identity, "decision": "validation-candidate", "approval_enabled": False, "publish_enabled": False}
    except (KeyError, TypeError, ValueError, pilot.Closed):
        raise FixtureError("invalid_private_receipt") from None


def execute_fixture():
    suffix = secrets.token_hex(4)
    profile = "dya-review-nicless-" + suffix
    vm = "dya-review-fixture-" + suffix
    profile_created = vm_created = False
    try:
        lxc("profile", "create", profile)
        profile_created = True
        lxc("profile", "device", "add", profile, "root", "disk", "path=/", "pool=default")
        lxc("init", IMAGE, vm, "--vm", "--profile", profile, timeout=90)
        vm_created = True
        lxc("config", "set", vm, "limits.cpu", "1")
        lxc("config", "set", vm, "limits.memory", "2GiB")
        instance = json.loads(lxc("query", f"/1.0/instances/{vm}"))
        if instance.get("expanded_devices") != {"root": {"path": "/", "pool": "default", "type": "disk"}}:
            raise FixtureError("vm_device_boundary_failed")
        config = instance.get("expanded_config", {})
        if config.get("limits.cpu") != "1" or config.get("limits.memory") != "2GiB":
            raise FixtureError("vm_resource_limit_failed")
        lxc("start", vm, timeout=30)
        deadline = time.monotonic() + 90
        while True:
            try:
                output = lxc("exec", vm, "--", "/usr/bin/env", "-i", "PATH=/usr/bin:/bin", "/usr/bin/timeout", "5s", "/usr/bin/python3", "-c", GUEST, timeout=10)
                break
            except FixtureError:
                if time.monotonic() >= deadline:
                    raise FixtureError("vm_agent_unavailable") from None
                time.sleep(2)
        try:
            guest = json.loads(output)
        except ValueError:
            raise FixtureError("vm_fixture_invalid_output") from None
        if guest != {"value": 42, "interfaces": ["lo"], "credential_paths_absent": True}:
            raise FixtureError("vm_fixture_boundary_failed")
        return {"preset": "vm-inert-fixture", "status": "passed", "value": 42, "nic_absent": True, "host_shares_absent": True, "credential_paths_absent": True, "cpu_limit": "1", "memory_limit": "2GiB", "execution": "inert-only"}
    finally:
        # A partial init can leave an instance even when init reports failure.
        removed = subprocess.run(["lxc", "delete", "--force", vm], capture_output=True, timeout=30, check=False)
        if profile_created:
            profile_removed = subprocess.run(["lxc", "profile", "delete", profile], capture_output=True, timeout=30, check=False)
            if profile_removed.returncode:
                raise FixtureError("vm_cleanup_failed")
        if vm_created and removed.returncode:
            raise FixtureError("vm_cleanup_failed")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--receipt", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--allow-inert-vm-fixture", action="store_true")
    args = parser.parse_args()
    try:
        if not args.allow_inert_vm_fixture:
            raise FixtureError("operator_ack_required")
        result = validate_receipt(json.loads(args.receipt.read_text()))
        result["vm_fixture"] = execute_fixture()
        raw = json.dumps(result, sort_keys=True, separators=(",", ":"))
        if len(raw.encode()) > 4096:
            raise FixtureError("receipt_over_limit")
        fd = os.open(args.output, os.O_CREAT | os.O_EXCL | os.O_WRONLY | os.O_NOFOLLOW, 0o600)
        with os.fdopen(fd, "w") as out:
            out.write(raw + "\n")
        print(raw)
        return 0
    except FixtureError as error:
        print(json.dumps({"schema": 1, "decision": "defer", "reason": error.code}, sort_keys=True))
        return 2
    except (OSError, ValueError, subprocess.TimeoutExpired):
        print(json.dumps({"schema": 1, "decision": "defer", "reason": "fixture_unavailable"}, sort_keys=True))
        return 2

if __name__ == "__main__":
    sys.exit(main())
