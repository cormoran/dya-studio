#!/usr/bin/env python3
"""Operator-owned, fixed DYA validation in a disposable NIC-less LXD VM."""
import argparse
import hashlib
import io
import json
import os
from pathlib import Path
import re
import resource
import secrets
import stat
import subprocess
import sys
import tarfile
import tempfile
import time

import policy

IMAGE = re.compile(r"[0-9a-f]{64}\Z")
MAX_SOURCE = 32 * 1024 * 1024
MAX_BUNDLE = 2 * 1024 * 1024 * 1024
MAX_OUTPUT = 64 * 1024
PRESETS = (
    ("vm-typecheck", ("/work/source/node", "/work/source/node_modules/typescript/bin/tsc", "-b")),
    ("vm-unit", ("/work/source/node", "/work/source/node_modules/jest/bin/jest.js",
                 "--runInBand", "--ci", "--silent")),
)
ISOLATION = {"vm": True, "network": "none", "mounts": "none", "credentials": "none",
             "devices": "none", "cpu_limit": 1, "memory_mib": 2048, "wall_seconds": 1200}


def require(ok, code):
    if not ok:
        raise policy.Closed(code)


def private_json(path):
    p = Path(path)
    info = p.stat()
    require(stat.S_ISREG(info.st_mode) and info.st_mode & 0o077 == 0 and info.st_size <= 4096,
            "operator_config_not_private")
    return json.loads(p.read_text())


def digest_file(path, limit):
    p = Path(path)
    require(p.is_file() and p.stat().st_size <= limit, "artifact_unavailable")
    digest = hashlib.sha256()
    with p.open("rb") as stream:
        while chunk := stream.read(1024 * 1024):
            digest.update(chunk)
    return digest.hexdigest()


def load_manifest(path):
    manifest = private_json(path)
    policy.exact(manifest, ("schema", "main_sha", "image_fingerprint", "bundle_path",
                            "bundle_sha256", "lock_sha256", "harness_sha256"))
    require(manifest["schema"] == 1, "invalid_manifest")
    policy.sha(manifest["main_sha"])
    for key in ("image_fingerprint", "bundle_sha256", "lock_sha256", "harness_sha256"):
        require(IMAGE.fullmatch(manifest[key]) is not None, "invalid_manifest")
    require(digest_file(manifest["bundle_path"], MAX_BUNDLE) == manifest["bundle_sha256"],
            "bundle_mismatch")
    require(digest_file(__file__, 1024 * 1024) == manifest["harness_sha256"], "harness_mismatch")
    return manifest


def git(repo, *args, cap=8192):
    result = subprocess.run(["git", "-C", str(repo), *args], stdout=subprocess.PIPE,
                            stderr=subprocess.DEVNULL, timeout=30, check=False)
    require(result.returncode == 0 and len(result.stdout) <= cap, "source_unavailable")
    return result.stdout


def verify_identity(identity, manifest, repo):
    policy.exact(identity, ("repository", "pr", "policy_sha", "head_sha", "base_sha",
                            "merge_base_sha"))
    require(identity["repository"] == policy.REPO and type(identity["pr"]) is int
            and 0 <= identity["pr"] <= 1_000_000_000, "invalid_identity")
    for key in ("policy_sha", "head_sha", "base_sha", "merge_base_sha"):
        policy.sha(identity[key])
    require(identity["policy_sha"] == manifest["main_sha"], "policy_changed")
    for key in ("head_sha", "base_sha", "merge_base_sha"):
        require(git(repo, "rev-parse", "--verify", identity[key] + "^{commit}").strip().decode()
                == identity[key], "source_unavailable")
    require(git(repo, "merge-base", identity["base_sha"], identity["head_sha"]).strip().decode()
            == identity["merge_base_sha"], "merge_base_mismatch")
    lock = git(repo, "show", identity["head_sha"] + ":package-lock.json", cap=1024 * 1024)
    require(hashlib.sha256(lock).hexdigest() == manifest["lock_sha256"], "lockfile_changed")


def source_archive(repo, head, destination):
    # git archive obeys a PR-controlled .gitattributes export-ignore rule, so
    # enumerate the immutable tree directly and include every regular blob.
    listing = git(repo, "ls-tree", "-r", "-z", "--full-tree", head, cap=1024 * 1024)
    entries = listing.split(b"\0")
    require(entries[-1] == b"" and 1 < len(entries) <= 2001, "source_over_limit")
    count = size = 0
    with tarfile.open(destination, "w") as archive:
        for entry in entries[:-1]:
            try:
                meta, raw_path = entry.split(b"\t", 1)
                mode, kind, oid = meta.split(b" ")
                path = raw_path.decode("utf-8")
            except (ValueError, UnicodeDecodeError):
                raise policy.Closed("unsafe_source_archive") from None
            require(mode in (b"100644", b"100755") and kind == b"blob"
                    and re.fullmatch(rb"[0-9a-f]{40,64}", oid) is not None
                    and policy.safe_path(path) and path != "node"
                    and not path.startswith("node_modules/") and path != "node_modules",
                    "unsafe_source_archive")
            length = int(git(repo, "cat-file", "-s", oid.decode(), cap=32).strip())
            count += 1
            size += length
            require(count <= 2000 and size <= MAX_SOURCE, "source_over_limit")
            content = git(repo, "cat-file", "blob", oid.decode(), cap=length)
            require(len(content) == length, "source_unavailable")
            item = tarfile.TarInfo(path)
            item.size = length
            item.mode = 0o755 if mode == b"100755" else 0o644
            archive.addfile(item, io.BytesIO(content))
    require(destination.stat().st_size <= MAX_SOURCE, "source_over_limit")
    return digest_file(destination, MAX_SOURCE)


def limited_command(argv, timeout=120, output_cap=MAX_OUTPUT):
    with tempfile.TemporaryFile() as output:
        def limit_output():
            resource.setrlimit(resource.RLIMIT_FSIZE, (output_cap, output_cap))
        start = time.monotonic()
        child = subprocess.Popen(argv, stdout=output, stderr=subprocess.STDOUT,
                                 stdin=subprocess.DEVNULL, preexec_fn=limit_output)
        try:
            code = child.wait(timeout=timeout)
        except subprocess.TimeoutExpired:
            child.kill()
            child.wait(timeout=10)
            raise policy.Closed("vm_timeout") from None
        seconds = int(time.monotonic() - start)
        output.seek(0)
        data = output.read(output_cap + 1)
        require(len(data) < output_cap, "vm_output_over_limit")
        return code, seconds, hashlib.sha256(data).hexdigest(), len(data)


def lxc(*args, timeout=120):
    code, _seconds, _digest, _size = limited_command(("lxc", *args), timeout=timeout)
    require(code == 0, "lxd_operation_failed")


def lxc_instance(name):
    result = subprocess.run(("lxc", "query", "/1.0/instances/" + name),
                            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                            timeout=30, check=False)
    require(result.returncode == 0 and len(result.stdout) <= 65536,
            "lxd_inspection_failed")
    return json.loads(result.stdout)


def verify_vm(name):
    info = lxc_instance(name)
    devices = info.get("expanded_devices")
    require(isinstance(devices, dict) and set(devices) == {"root"}, "vm_devices_unverified")
    root = devices["root"]
    require(root.get("type") == "disk" and root.get("path") == "/"
            and root.get("pool") == "default" and root.get("size") == "8GiB"
            and "source" not in root, "vm_devices_unverified")
    config = info.get("expanded_config", {})
    require(config.get("limits.cpu") == "1" and config.get("limits.memory") == "2GiB"
            and config.get("limits.processes") == "256"
            and info.get("type") == "virtual-machine"
            and not any(k.startswith(("raw.", "cloud-init.", "user.", "security.privileged"))
                        for k in config), "vm_limits_unverified")


def wait_guest(name):
    end = time.monotonic() + 120
    while time.monotonic() < end:
        code, _secs, _digest, _size = limited_command(
            ("lxc", "exec", name, "--", "/bin/true"), timeout=10)
        if code == 0:
            return
        time.sleep(2)
    raise policy.Closed("vm_not_ready")


def guest(name, *argv, timeout=120):
    return limited_command(("lxc", "exec", name, "--cwd", "/work/source", "--",
                            "env", "-i", "PATH=/usr/bin:/bin", "HOME=/tmp",
                            "CI=1", *argv), timeout=timeout)


def run(identity, manifest_path, repo, *, probe=False):
    manifest = load_manifest(manifest_path)
    verify_identity(identity, manifest, repo)
    with tempfile.TemporaryDirectory(prefix="dya-vm-source-") as work:
        archive = Path(work) / "source.tar"
        source_sha = source_archive(repo, identity["head_sha"], archive)
        run_id = secrets.token_hex(12)
        name = "dya-val-" + run_id
        profile = "dya-val-" + run_id
        created_profile = created_vm = False
        outcome = None
        cleanup_ok = True
        try:
            lxc("profile", "create", profile)
            created_profile = True
            lxc("profile", "device", "add", profile, "root", "disk", "pool=default",
                "path=/", "size=8GiB")
            lxc("profile", "set", profile, "limits.cpu", "1")
            lxc("profile", "set", profile, "limits.memory", "2GiB")
            lxc("profile", "set", profile, "limits.processes", "256")
            created_vm = True
            lxc("launch", manifest["image_fingerprint"], name, "--vm", "--profile", profile,
                timeout=180)
            verify_vm(name)
            wait_guest(name)
            lxc("exec", name, "--", "mkdir", "-p", "/work/source")
            if probe:
                code, seconds, output_sha, output_bytes = guest(
                    name, "/usr/bin/python3", "-c",
                    "import os; print(sorted(os.listdir('/sys/class/net')))",
                    timeout=15)
                require(code == 0 and output_bytes <= 1024, "probe_failed")
                # The host expanded device and limit checks are authoritative;
                # this guest check only supplements them.
                try:
                    guest(name, "/usr/bin/python3", "-c", "print('x'*100000)", timeout=15)
                except policy.Closed as error:
                    require(error.code == "vm_output_over_limit", "output_guard_failed")
                else:
                    raise policy.Closed("output_guard_failed")
                outcome = {"run_id": run_id, "probe": "passed", "image_fingerprint":
                           manifest["image_fingerprint"], "source_archive_sha256": source_sha,
                           "output_sha256": output_sha, "seconds": seconds}
            else:
                lxc("file", "push", manifest["bundle_path"], name + "/root/bundle.tar",
                    timeout=180)
                lxc("file", "push", str(archive), name + "/root/source.tar", timeout=90)
                lxc("exec", name, "--", "tar", "-xf", "/root/source.tar", "-C", "/work/source",
                    timeout=90)
                lxc("exec", name, "--", "tar", "-xf", "/root/bundle.tar", "-C", "/work/source",
                    timeout=120)
                results = []
                start = time.monotonic()
                for preset, command in PRESETS:
                    remaining = int(1200 - (time.monotonic() - start))
                    require(remaining > 0, "vm_timeout")
                    code, seconds, output_sha, output_bytes = guest(
                        name, *command, timeout=min(600, remaining))
                    results.append({"id": preset, "status": "passed" if code == 0 else "failed",
                                    "head_sha": identity["head_sha"], "seconds": seconds,
                                    "exit_code": code, "output_sha256": output_sha,
                                    "output_bytes": output_bytes})
                    if code != 0:
                        break
                outcome = {"schema": 2, "producer": "vm_runner_v1", "run_id": run_id,
                           "identity": identity, "harness_sha": manifest["harness_sha256"],
                           "image_fingerprint": manifest["image_fingerprint"],
                           "bundle_sha256": manifest["bundle_sha256"],
                           "source_archive_sha256": source_sha,
                           "isolation": ISOLATION, "presets": results}
        finally:
            if created_vm:
                try:
                    code, _t, _h, _n = limited_command(("lxc", "delete", "-f", name), timeout=90)
                    cleanup_ok = cleanup_ok and code == 0
                except Exception:
                    cleanup_ok = False
            if created_profile:
                try:
                    code, _t, _h, _n = limited_command(("lxc", "profile", "delete", profile), timeout=30)
                    cleanup_ok = cleanup_ok and code == 0
                except Exception:
                    cleanup_ok = False
            if created_vm:
                try:
                    lxc_instance(name)
                    cleanup_ok = False
                except policy.Closed:
                    pass
            require(cleanup_ok, "vm_cleanup_failed")
        return outcome


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("run", "probe"))
    parser.add_argument("--manifest", type=Path, required=True)
    parser.add_argument("--identity", type=Path, required=True)
    parser.add_argument("--repo", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    try:
        identity = private_json(args.identity)
        receipt = run(identity, args.manifest, args.repo, probe=args.command == "probe")
        raw = json.dumps(receipt, sort_keys=True, separators=(",", ":")).encode()
        require(len(raw) <= 4096, "receipt_over_limit")
        fd = os.open(args.output, os.O_CREAT | os.O_EXCL | os.O_WRONLY | os.O_NOFOLLOW, 0o600)
        with os.fdopen(fd, "wb") as stream:
            stream.write(raw + b"\n")
            stream.flush()
            os.fsync(stream.fileno())
        passed = args.command == "probe" or (
            len(receipt["presets"]) == 2
            and all(item["status"] == "passed" for item in receipt["presets"]))
        print(json.dumps({"status": "passed" if passed else "failed",
                          "run_id": receipt["run_id"]}))
        return 0 if passed else 2
    except Exception as error:
        code = error.code if isinstance(error, policy.Closed) else "vm_runner_failed"
        print(json.dumps({"status": "defer", "reason": code}))
        return 2


if __name__ == "__main__":
    sys.exit(main())
