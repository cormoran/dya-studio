#!/usr/bin/env python3
"""Private, read-only PR review routing pilot. No code execution or publication."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request

REPO = "cormoran/dya-studio"
SHA = re.compile(r"[0-9a-f]{40}\Z")
MAX_RESPONSE = 2_000_000
HUNK = re.compile(r"@@ -(?:[0-9]+)(?:,([0-9]+))? \+(?:[0-9]+)(?:,([0-9]+))? @@")
CONTROL = Path.home() / ".config/dya-pr-review/pilot.json"

class Closed(Exception):
    def __init__(self, code):
        self.code = code


def exact(obj, keys):
    if not isinstance(obj, dict) or set(obj) != set(keys):
        raise Closed("malformed_input")


def sha(value):
    if not isinstance(value, str) or not SHA.fullmatch(value):
        raise Closed("invalid_sha")
    return value


def run_git(*args):
    result = subprocess.run(["git", *args], capture_output=True, check=False)
    if result.returncode:
        raise Closed("policy_not_on_trusted_main")
    return result.stdout


def load_policy(main_sha):
    sha(main_sha)
    run_git("merge-base", "--is-ancestor", main_sha, "refs/remotes/origin/main")
    raw = run_git("show", f"{main_sha}:.github/pr-review.yml")
    if len(raw) > 100_000:
        raise Closed("malformed_policy")
    try:
        policy = json.loads(raw)
        exact(policy, ["schema", "repository", "review_focus", "required_observations", "limits", "routing", "presets"])
        exact(policy["limits"], ["max_files", "max_patch_bytes"])
        exact(policy["routing"], ["software_prefixes", "software_presets", "hardware_prefixes", "static_prefixes", "static_files"])
        for field in ("review_focus", "required_observations"):
            values = policy[field]
            if not isinstance(values, list) or not 1 <= len(values) <= 5 or any(not isinstance(item, str) or not 1 <= len(item.encode("utf-8")) <= 80 or any(ord(ch) < 32 or ord(ch) == 127 for ch in item) for item in values):
                raise ValueError()
        if policy["schema"] != 1 or policy["repository"] != REPO:
            raise ValueError()
        if policy["limits"] != {"max_files": 300, "max_patch_bytes": 1000000}:
            raise ValueError()
        if policy["presets"] != {
            "vm-typecheck": {"kind": "vm-software", "timeout_seconds": 600},
            "vm-unit": {"kind": "vm-software", "timeout_seconds": 600},
            "hardware-maintainer": {"kind": "human-hardware", "timeout_seconds": 0},
            "vm-inert-fixture": {"kind": "operator-fixture", "timeout_seconds": 5},
        }:
            raise ValueError()
        routing = policy["routing"]
        for key in ("software_prefixes", "hardware_prefixes", "static_prefixes", "static_files"):
            if not isinstance(routing[key], list) or not routing[key] or any(not isinstance(x, str) or not x or x.startswith("/") or ".." in x for x in routing[key]):
                raise ValueError()
        if routing["software_presets"] != ["vm-typecheck", "vm-unit"]:
            raise ValueError()
    except (ValueError, TypeError, KeyError, Closed):
        raise Closed("malformed_policy") from None
    return policy


def api(path):
    req = urllib.request.Request("https://api.github.com" + path, headers={"Accept": "application/vnd.github+json", "User-Agent": "dya-private-review-pilot/1"})
    try:
        with urllib.request.urlopen(req, timeout=20) as response:
            if response.status != 200 or response.geturl() != req.full_url:
                raise Closed("fetch_failed")
            data = response.read(MAX_RESPONSE + 1)
        if len(data) > MAX_RESPONSE:
            raise Closed("response_too_large")
        return json.loads(data)
    except (urllib.error.URLError, TimeoutError, ValueError):
        raise Closed("fetch_failed") from None


def verify_fresh_main(policy_sha):
    try:
        current = sha(api(f"/repos/{REPO}/git/ref/heads/main")["object"]["sha"])
    except (KeyError, TypeError):
        raise Closed("main_ref_unavailable") from None
    if current != policy_sha:
        raise Closed("policy_not_current_main")


def fetch_snapshot(pr_number):
    root = f"/repos/{REPO}"
    before = api(f"{root}/pulls/{pr_number}")
    try:
        base, head = sha(before["base"]["sha"]), sha(before["head"]["sha"])
    except (KeyError, TypeError):
        raise Closed("incomplete_pr") from None
    if type(before.get("changed_files")) is not int or before["changed_files"] > 300:
        raise Closed("incomplete_files")
    compare = api(f"{root}/compare/{base}...{head}")
    pages = []
    for page in range(1, 5):
        files = api(f"{root}/pulls/{pr_number}/files?per_page=100&page={page}")
        if not isinstance(files, list):
            raise Closed("incomplete_files")
        pages.append(files)
        if len(files) < 100:
            break
    else:
        raise Closed("incomplete_files")
    after = api(f"{root}/pulls/{pr_number}")
    return {"before": before, "after": after, "compare": compare, "file_pages": pages, "review_complete": False, "review_signal": None}


def valid_pr(obj, repo, number):
    try:
        if obj["number"] != number or obj["state"] != "open" or obj["draft"] is not False:
            raise Closed("pr_not_reviewable")
        if obj["base"]["repo"]["full_name"] != repo or obj["base"]["ref"] != "main":
            raise Closed("wrong_base")
        return sha(obj["head"]["sha"]), sha(obj["base"]["sha"]), obj["changed_files"]
    except (KeyError, TypeError):
        raise Closed("incomplete_pr") from None


def safe_path(path):
    return isinstance(path, str) and 0 < len(path.encode("utf-8")) <= 512 and not path.startswith("/") and all(part not in ("", ".", "..") for part in path.split("/")) and not any(ord(c) < 32 or ord(c) == 127 or c == "\\" for c in path)


def patch_counts(patch):
    old_remaining = new_remaining = None
    added = deleted = hunks = 0
    for line in patch.splitlines():
        if line.startswith("@@"):
            if old_remaining not in (None, 0) or new_remaining not in (None, 0):
                raise Closed("incomplete_diff")
            match = HUNK.match(line)
            if not match:
                raise Closed("incomplete_diff")
            old_remaining = int(match.group(1) or 1)
            new_remaining = int(match.group(2) or 1)
            hunks += 1
        elif line.startswith("\\ No newline at end of file"):
            continue
        elif old_remaining is None or new_remaining is None:
            raise Closed("incomplete_diff")
        elif line.startswith("+"):
            added += 1
            new_remaining -= 1
        elif line.startswith("-"):
            deleted += 1
            old_remaining -= 1
        elif line.startswith(" "):
            old_remaining -= 1
            new_remaining -= 1
        else:
            raise Closed("incomplete_diff")
        if old_remaining < 0 or new_remaining < 0:
            raise Closed("incomplete_diff")
    if not hunks or old_remaining != 0 or new_remaining != 0:
        raise Closed("incomplete_diff")
    return added, deleted


def materialize(snapshot, repo, number, policy):
    if not isinstance(snapshot, dict):
        raise Closed("incomplete_snapshot")
    first = valid_pr(snapshot.get("before"), repo, number)
    last = valid_pr(snapshot.get("after"), repo, number)
    if first != last:
        raise Closed("pr_changed_during_read")
    head, base, count = first
    if type(count) is not int or count < 1 or count > policy["limits"]["max_files"]:
        raise Closed("incomplete_files")
    try:
        compare = snapshot["compare"]
        merge_base = sha(compare["merge_base_commit"]["sha"])
        if sha(compare["base_commit"]["sha"]) != base:
            raise Closed("compare_mismatch")
        commits = compare["commits"]
        if not isinstance(commits, list) or not commits or len(commits) > 250 or type(compare["total_commits"]) is not int or compare["total_commits"] != len(commits) or sha(commits[-1]["sha"]) != head:
            raise Closed("compare_mismatch")
        pages = snapshot["file_pages"]
        if not isinstance(pages, list) or not pages or any(not isinstance(p, list) or len(p) > 100 for p in pages) or any(len(p) != 100 for p in pages[:-1]) or len(pages[-1]) == 100:
            raise Closed("incomplete_files")
        files = [f for page in pages for f in page]
        immutable_files = compare["files"]
        if not isinstance(immutable_files, list) or len(immutable_files) != count or len(files) != count or len({f["filename"] for f in files}) != count or len({f["filename"] for f in immutable_files}) != count:
            raise Closed("incomplete_files")
        immutable_by_path = {f["filename"]: f for f in immutable_files}
        if set(immutable_by_path) != {f["filename"] for f in files}:
            raise Closed("compare_files_mismatch")
        for f in files:
            pinned = immutable_by_path[f["filename"]]
            for field in ("filename", "status", "additions", "deletions", "changes", "patch", "previous_filename"):
                if f.get(field) != pinned.get(field):
                    raise Closed("compare_files_mismatch")
        total_patch = 0
        for f in files:
            if not safe_path(f["filename"]) or f.get("status") not in ("added", "modified", "removed", "renamed", "copied", "changed"):
                raise Closed("incomplete_files")
            patch = f.get("patch")
            if not isinstance(patch, str) or not patch.startswith("@@"):
                raise Closed("incomplete_diff")
            if type(f.get("additions")) is not int or type(f.get("deletions")) is not int:
                raise Closed("incomplete_diff")
            added, deleted = patch_counts(patch)
            if added != f["additions"] or deleted != f["deletions"]:
                raise Closed("incomplete_diff")
            total_patch += len(patch.encode("utf-8"))
        if total_patch > policy["limits"]["max_patch_bytes"]:
            raise Closed("incomplete_diff")
    except (KeyError, TypeError, UnicodeError):
        raise Closed("incomplete_files") from None
    return {"head": head, "base": base, "merge_base": merge_base, "files": files}


def route(files, policy, review_complete, signal):
    paths = [f["filename"] for f in files]
    rules = policy["routing"]
    hardware = any(any(p.startswith(prefix) for prefix in rules["hardware_prefixes"]) for p in paths)
    if hardware:
        return "static-review-only", "hardware_pending", [], ["hardware-maintainer"]
    software = all(any(p.startswith(prefix) for prefix in rules["software_prefixes"]) for p in paths)
    static = all(p in rules["static_files"] or any(p.startswith(prefix) for prefix in rules["static_prefixes"]) for p in paths)
    if not software and not static:
        return "static-review-only", "mixed_or_unclassified_paths", [], []
    if static:
        return "static-review-only", "static_paths", [], []
    if review_complete is not True:
        return "static-review-only", "reviewer_unavailable", [], []
    # Signal is a veto or extra verification request only. It never grants a preset.
    if not isinstance(signal, dict) or set(signal) != {"uncertainty", "extra_needs"} or signal["uncertainty"] not in ("low", "high", "unknown") or not isinstance(signal["extra_needs"], list) or any(x not in ("vm-typecheck", "vm-unit", "hardware-maintainer") for x in signal["extra_needs"]):
        return "defer", "invalid_review_signal", [], []
    if signal["uncertainty"] != "low" or "hardware-maintainer" in signal["extra_needs"]:
        return "static-review-only", "uncertainty_or_hardware_need", [], sorted(set(signal["extra_needs"]))
    return "validation-candidate", "trusted_software_paths", sorted(set(rules["software_presets"] + signal["extra_needs"])), []


def plan(repo, number, policy_sha, snapshot, state_dir):
    if repo != REPO or type(number) is not int or number < 1 or number > 1_000_000_000:
        raise Closed("invalid_intake")
    policy = load_policy(policy_sha)
    bound = materialize(snapshot, repo, number, policy)
    decision, reason, presets, pending = route(bound["files"], policy, snapshot.get("review_complete"), snapshot.get("review_signal"))
    identity = {"repository": repo, "pr": number, "policy_sha": policy_sha, "head_sha": bound["head"], "base_sha": bound["base"], "merge_base_sha": bound["merge_base"]}
    result = {**identity, "decision": decision, "reason": reason, "presets": presets, "pending": pending, "publish_enabled": False, "approval_enabled": False}
    if "hardware-maintainer" in pending:
        result["manual_handoff"] = {**identity, "kind": "hardware-maintainer", "status": "open-pending", "execution": "disabled"}
    # The dispatch contract is a data record, not an executor or permission grant.
    if decision == "validation-candidate":
        result["dispatch"] = {**identity, "presets": presets, "executor": "disabled", "max_seconds_per_preset": 600, "network": "none", "credentials": "none"}
    key = hashlib.sha256(json.dumps(identity, sort_keys=True).encode()).hexdigest()
    state_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
    target = state_dir / (key + ".json")
    record = json.dumps(result, sort_keys=True, separators=(",", ":"))
    fd, temporary = tempfile.mkstemp(prefix=".pending-", dir=state_dir)
    try:
        with os.fdopen(fd, "w") as out:
            out.write(record)
            out.flush()
            os.fsync(out.fileno())
        try:
            os.link(temporary, target, follow_symlinks=False)
            result["duplicate"] = False
        except FileExistsError:
            try:
                saved = target.read_text()
                if saved != record:
                    raise Closed("duplicate_conflict")
            except (OSError, UnicodeError):
                raise Closed("duplicate_conflict") from None
            result["duplicate"] = True
    finally:
        os.unlink(temporary)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=["plan", "dry-run"])
    parser.add_argument("--repo", required=True)
    parser.add_argument("--pr", required=True, type=int)
    parser.add_argument("--fixture", type=Path)
    parser.add_argument("--policy-sha")
    parser.add_argument("--control", type=Path, default=CONTROL)
    parser.add_argument("--state-dir", type=Path, default=Path.home() / ".local/state/dya-pr-review")
    args = parser.parse_args()
    try:
        if args.mode == "plan":
            if args.fixture or args.policy_sha:
                raise Closed("invalid_intake")
            control = json.loads(args.control.read_text())
            exact(control, ["repository", "pinned_main_sha"])
            if control["repository"] != REPO:
                raise Closed("invalid_control")
            policy_sha = sha(control["pinned_main_sha"])
            if args.repo != REPO or args.pr < 1 or args.pr > 1_000_000_000:
                raise Closed("invalid_intake")
            load_policy(policy_sha)
            verify_fresh_main(policy_sha)
            snapshot = fetch_snapshot(args.pr)
            verify_fresh_main(policy_sha)
        else:
            if not args.fixture or not args.policy_sha:
                raise Closed("invalid_intake")
            policy_sha = sha(args.policy_sha)
            snapshot = json.loads(args.fixture.read_text())
        result = plan(args.repo, args.pr, policy_sha, snapshot, args.state_dir)
    except Closed as error:
        result = {"decision": "defer", "reason": error.code, "presets": [], "publish_enabled": False, "approval_enabled": False}
    except (OSError, ValueError):
        result = {"decision": "defer", "reason": "input_unavailable", "presets": [], "publish_enabled": False, "approval_enabled": False}
    print(json.dumps(result, sort_keys=True, separators=(",", ":")))
    return 0 if result["decision"] != "defer" else 2

if __name__ == "__main__":
    sys.exit(main())
