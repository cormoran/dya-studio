#!/usr/bin/env python3
"""Disabled by default GitHub App PR review intake and review-only worker."""
import argparse
import base64
from contextlib import contextmanager
import hashlib
import hmac
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import sqlite3
import socket
import stat
import sys
import time
from urllib.parse import quote

import policy

MAX_EVENT = 128 * 1024
MAX_CONTENT = 64 * 1024
MAX_FILE = 32 * 1024
DELIVERY = re.compile(r"[0-9a-fA-F-]{36}\Z")
ACTIONS = frozenset(("opened", "reopened", "synchronize", "ready_for_review", "edited"))
IDENTITY = ("repository", "pr", "policy_sha", "head_sha", "base_sha", "merge_base_sha")


def require(condition, code):
    if not condition:
        raise policy.Closed(code)


def private_file(path):
    p = Path(path)
    info = p.stat()
    require(stat.S_ISREG(info.st_mode) and info.st_mode & 0o077 == 0 and info.st_size <= 65536, "private_file_required")
    return p.read_bytes()


def config(path):
    raw = json.loads(private_file(path))
    required = {"schema", "enabled", "repository", "repository_id", "installation_id",
                "app_id", "webhook_secret_file", "app_key_file", "state_dir",
                "pinned_main_sha", "reviewer_backend", "allow_external_review",
                "validation_enabled", "validation_manifest_file", "runner_receipt_dir",
                "approval_enabled"}
    optional = {"reviewer_socket"}
    require(isinstance(raw, dict) and required <= set(raw)
            and set(raw) <= required | optional, "invalid_config")
    require(raw["schema"] == 1 and raw["repository"] == policy.REPO, "invalid_config")
    for name in ("repository_id", "installation_id", "app_id"):
        require(type(raw[name]) is int and raw[name] > 0, "invalid_config")
    for name in ("enabled", "allow_external_review", "validation_enabled", "approval_enabled"):
        require(type(raw[name]) is bool, "invalid_config")
    require(raw["approval_enabled"] is False, "approval_not_configured")
    policy.sha(raw["pinned_main_sha"])
    require(raw["reviewer_backend"] in ("disabled", "codex_subscription"), "invalid_reviewer")
    if raw["reviewer_backend"] == "codex_subscription":
        require(raw["allow_external_review"] is True
                and set(raw) == required | optional
                and isinstance(raw["reviewer_socket"], str)
                and raw["reviewer_socket"] == "/run/dya-codex-review/reviewer.sock",
                "external_review_not_authorized")
    else:
        require(raw["allow_external_review"] is False and not (set(raw) & optional),
                "external_review_not_authorized")
    if raw["validation_enabled"]:
        require(isinstance(raw["validation_manifest_file"], str)
                and bool(raw["validation_manifest_file"])
                and isinstance(raw["runner_receipt_dir"], str)
                and bool(raw["runner_receipt_dir"]), "validation_config_missing")
    return raw


def webhook(headers, body, cfg):
    require(len(body) <= MAX_EVENT, "event_over_limit")
    signature = headers.get("X-Hub-Signature-256", "")
    require(re.fullmatch(r"sha256=[0-9a-f]{64}", signature) is not None, "invalid_signature")
    secret = private_file(cfg["webhook_secret_file"]).strip()
    require(len(secret) >= 32, "missing_secret")
    expected = "sha256=" + hmac.new(secret, body, hashlib.sha256).hexdigest()
    require(hmac.compare_digest(signature, expected), "invalid_signature")
    require(headers.get("X-GitHub-Event") == "pull_request", "unsupported_event")
    delivery = headers.get("X-GitHub-Delivery", "")
    require(DELIVERY.fullmatch(delivery) is not None, "invalid_delivery")
    event = json.loads(body)
    require(isinstance(event, dict) and event.get("action") in ACTIONS, "unsupported_action")
    repo = event.get("repository", {})
    installation = event.get("installation", {})
    pr = event.get("pull_request", {})
    require(repo.get("full_name") == cfg["repository"] and repo.get("id") == cfg["repository_id"]
            and installation.get("id") == cfg["installation_id"], "wrong_installation")
    number = event.get("number")
    require(type(number) is int and 0 < number <= 1_000_000_000 and pr.get("number") == number,
            "invalid_pr")
    head = policy.sha(pr.get("head", {}).get("sha"))
    base = policy.sha(pr.get("base", {}).get("sha"))
    require(pr.get("base", {}).get("repo", {}).get("full_name") == cfg["repository"]
            and pr.get("base", {}).get("ref") == "main", "wrong_base")
    return {"delivery": delivery.lower(), "repository": cfg["repository"], "pr": number,
            "head_sha": head, "base_sha": base}


@contextmanager
def database(path):
    directory = Path(path).parent
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    require(directory.stat().st_mode & 0o077 == 0, "state_not_private")
    con = sqlite3.connect(path, timeout=30, isolation_level=None)
    try:
        con.execute("PRAGMA journal_mode=WAL")
        con.execute("PRAGMA synchronous=FULL")
        con.execute("""CREATE TABLE IF NOT EXISTS jobs (
          delivery TEXT PRIMARY KEY, pr INTEGER NOT NULL, head TEXT NOT NULL, base TEXT NOT NULL,
          status TEXT NOT NULL, reason TEXT NOT NULL, created INTEGER NOT NULL)""")
        con.execute("""CREATE TABLE IF NOT EXISTS audit (
          id INTEGER PRIMARY KEY, delivery TEXT NOT NULL, pr INTEGER NOT NULL,
          head TEXT NOT NULL, base TEXT NOT NULL, merge_base TEXT NOT NULL, policy TEXT NOT NULL,
          decision TEXT NOT NULL, reason TEXT NOT NULL, pending TEXT NOT NULL, created INTEGER NOT NULL)""")
        con.execute("""CREATE TABLE IF NOT EXISTS validations (
          run_id TEXT PRIMARY KEY, pr INTEGER NOT NULL, head TEXT NOT NULL,
          base TEXT NOT NULL, merge_base TEXT NOT NULL, policy TEXT NOT NULL,
          created INTEGER NOT NULL)""")
        yield con
    finally:
        con.close()


def enqueue(con, event):
    con.execute("BEGIN IMMEDIATE")
    try:
        row = con.execute("SELECT pr,head,base FROM jobs WHERE delivery=?", (event["delivery"],)).fetchone()
        if row:
            require(row == (event["pr"], event["head_sha"], event["base_sha"]), "delivery_conflict")
            con.execute("COMMIT")
            return False
        con.execute("INSERT INTO jobs VALUES (?,?,?,?,?,?,?)",
                    (event["delivery"], event["pr"], event["head_sha"], event["base_sha"],
                     "queued", "queued", int(time.time())))
        con.execute("COMMIT")
        return True
    except BaseException:
        con.execute("ROLLBACK")
        raise


def claim(con):
    con.execute("BEGIN IMMEDIATE")
    try:
        row = con.execute("SELECT delivery,pr,head,base FROM jobs WHERE status='queued' ORDER BY created,delivery LIMIT 1").fetchone()
        if row:
            con.execute("UPDATE jobs SET status='processing' WHERE delivery=?", (row[0],))
        con.execute("COMMIT")
        return row
    except BaseException:
        con.execute("ROLLBACK")
        raise


def finish(con, row, policy_sha, result):
    decision, reason = result["decision"], result["reason"]
    require(decision in ("defer", "static-review-only", "validation-candidate"), "invalid_decision")
    require(re.fullmatch(r"[a-z_]+", reason) is not None and len(reason) <= 64, "invalid_reason")
    pending = result.get("pending", [])
    require(pending in ([], ["hardware-maintainer"]), "invalid_pending")
    merge_base = result.get("merge_base_sha", "")
    require(merge_base == "" or policy.SHA.fullmatch(merge_base), "invalid_sha")
    con.execute("BEGIN IMMEDIATE")
    try:
        con.execute("INSERT INTO audit(delivery,pr,head,base,merge_base,policy,decision,reason,pending,created) VALUES (?,?,?,?,?,?,?,?,?,?)",
                    (*row, merge_base, policy_sha, decision, reason, json.dumps(pending), int(time.time())))
        con.execute("UPDATE jobs SET status='done',reason=? WHERE delivery=?", (reason, row[0]))
        con.execute("COMMIT")
    except BaseException:
        con.execute("ROLLBACK")
        raise


class GitHub:
    """Only this transport owns the App key and installation token."""
    def __init__(self, cfg):
        import jwt
        import requests
        self.cfg = cfg
        self.session = requests.Session()
        self.session.trust_env = False
        self.session.max_redirects = 0
        now = int(time.time())
        token = jwt.encode({"iat": now - 30, "exp": now + 540, "iss": str(cfg["app_id"])},
                           private_file(cfg["app_key_file"]), algorithm="RS256")
        self.base = "https://api.github.com"
        response = self.session.post(
            self.base + f"/app/installations/{cfg['installation_id']}/access_tokens",
            headers={"Authorization": "Bearer " + token, "Accept": "application/vnd.github+json"},
            json={"repositories": [cfg["repository"].split("/")[1]],
                  "permissions": {"contents": "read", "pull_requests": "read"}},
            timeout=15, allow_redirects=False)
        require(response.status_code == 201 and len(response.content) < 8192, "app_token_failed")
        self.token = response.json()["token"]

    def request(self, path, *, allow_missing=False):
        import requests
        require(path.startswith(f"/repos/{policy.REPO}/") and "://" not in path, "invalid_api_path")
        response = self.session.get(self.base + path,
            headers={"Authorization": "Bearer " + self.token, "Accept": "application/vnd.github+json"},
            timeout=20, allow_redirects=False, stream=True)
        try:
            if allow_missing and response.status_code == 404:
                return None
            require(response.status_code == 200, "github_read_failed")
            data = bytearray()
            for chunk in response.iter_content(65536):
                data.extend(chunk)
                require(len(data) <= policy.MAX_RESPONSE, "response_too_large")
            return json.loads(data)
        finally:
            response.close()

    def content(self, sha, path, missing=False):
        policy.sha(sha)
        require(policy.safe_path(path), "invalid_path")
        encoded = quote(path, safe="/")
        obj = self.request(f"/repos/{policy.REPO}/contents/{encoded}?ref={sha}", allow_missing=missing)
        if obj is None:
            return None
        require(obj.get("type") == "file" and obj.get("encoding") == "base64"
                and type(obj.get("size")) is int and obj["size"] <= MAX_FILE, "content_unavailable")
        data = base64.b64decode(obj["content"], validate=False)
        require(len(data) == obj["size"] and len(data) <= MAX_FILE, "content_unavailable")
        digest = hashlib.sha1(b"blob " + str(len(data)).encode() + b"\0" + data).hexdigest()
        require(obj.get("sha") == digest, "content_mismatch")
        try:
            return data.decode("utf-8")
        except UnicodeDecodeError:
            raise policy.Closed("binary_content") from None


def complete_content(gh, bound):
    chunks = []
    size = 0
    for file in bound["files"]:
        path = file["filename"]
        require(file.get("status") in ("modified", "added", "removed"), "unsupported_file_status")
        old = gh.content(bound["base"], path, missing=file["status"] == "added")
        new = gh.content(bound["head"], path, missing=file["status"] == "removed")
        require((old is None) == (file["status"] == "added")
                and (new is None) == (file["status"] == "removed"), "content_mismatch")
        item = {"path": path, "base": old, "head": new}
        size += len(json.dumps(item).encode())
        require(size <= MAX_CONTENT, "review_input_over_limit")
        chunks.append(item)
    return chunks


SCHEMA = {"type": "object", "properties": {
    "uncertainty": {"type": "string", "enum": ["low", "high", "unknown"]},
    "extra_needs": {"type": "array", "items": {"type": "string",
                       "enum": ["vm-typecheck", "vm-unit", "hardware-maintainer"]}},
    "blocking_findings": {"type": "boolean"},
    "findings": {"type": "array", "maxItems": 3, "items": {"type": "object",
                 "properties": {"path": {"type": "string", "maxLength": 512},
                                "line": {"type": "integer", "minimum": 1},
                                "issue": {"type": "string", "maxLength": 280}},
                 "required": ["path", "line", "issue"], "additionalProperties": False}}},
    "required": ["uncertainty", "extra_needs", "blocking_findings", "findings"],
    "additionalProperties": False}


def review_payload(policy_data, content):
    payload = json.dumps({"focus": policy_data["review_focus"],
                          "observations": policy_data["required_observations"],
                          "files": content}, separators=(",", ":"))
    require(len(payload.encode()) <= MAX_CONTENT, "review_input_over_limit")
    return payload


def validate_signal(signal):
    require(isinstance(signal, dict) and set(signal) == set(SCHEMA["required"])
            and signal["uncertainty"] in ("low", "high", "unknown")
            and isinstance(signal["extra_needs"], list)
            and all(x in ("vm-typecheck", "vm-unit", "hardware-maintainer") for x in signal["extra_needs"])
            and type(signal["blocking_findings"]) is bool
            and isinstance(signal["findings"], list) and len(signal["findings"]) <= 3,
            "invalid_review_signal")
    for finding in signal["findings"]:
        require(isinstance(finding, dict) and set(finding) == {"path", "line", "issue"}
                and policy.safe_path(finding["path"])
                and type(finding["line"]) is int and 1 <= finding["line"] <= 1_000_000
                and isinstance(finding["issue"], str)
                and 0 < len(finding["issue"].encode()) <= 280
                and all(ord(c) >= 32 and ord(c) != 127 for c in finding["issue"]),
                "invalid_review_signal")
    if signal["blocking_findings"]:
        signal["uncertainty"] = "high"
    del signal["blocking_findings"]
    del signal["findings"]
    return signal


def subscription_review(cfg, policy_data, content):
    require(cfg["allow_external_review"] is True, "external_review_not_authorized")
    payload = review_payload(policy_data, content).encode()
    path = Path(cfg["reviewer_socket"])
    try:
        info = path.lstat()
    except OSError:
        raise policy.Closed("reviewer_unavailable") from None
    require(stat.S_ISSOCK(info.st_mode) and info.st_uid == 0
            and info.st_mode & 0o007 == 0, "reviewer_unavailable")
    digest = hashlib.sha256(payload).hexdigest()
    try:
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as client:
            client.settimeout(180)
            client.connect(str(path))
            client.sendall(payload + b"\n")
            chunks = bytearray()
            while b"\n" not in chunks:
                part = client.recv(4097 - len(chunks))
                require(part and len(chunks) + len(part) <= 4096, "review_output_over_limit")
                chunks.extend(part)
        response = json.loads(chunks)
    except (OSError, ValueError):
        raise policy.Closed("reviewer_unavailable") from None
    require(isinstance(response, dict) and set(response) == {"payload_sha256", "signal"}
            and response["payload_sha256"] == digest, "invalid_review_signal")
    return validate_signal(response["signal"])


def fresh_identity(gh, policy_sha, number, head, base):
    policy.verify_fresh_main(policy_sha, gh.request)
    current = gh.request(f"/repos/{policy.REPO}/pulls/{number}")
    require(policy.valid_pr(current, policy.REPO, number)[:2] == (head, base),
            "stale_delivery")


def candidate(bound, cfg, number, review_status):
    if not cfg.get("validation_enabled"):
        return {"decision": "static-review-only", "reason": "vm_validation_unavailable",
                "merge_base_sha": bound["merge_base"], "pending": []}
    try:
        import vm_runner
        manifest = vm_runner.load_manifest(cfg["validation_manifest_file"])
        require(manifest["main_sha"] == cfg["pinned_main_sha"], "policy_changed")
    except (policy.Closed, OSError, ValueError, KeyError, TypeError):
        return {"decision": "static-review-only", "reason": "vm_validation_unavailable",
                "merge_base_sha": bound["merge_base"], "pending": []}
    identity = {"repository": policy.REPO, "pr": number,
                "policy_sha": cfg["pinned_main_sha"], "head_sha": bound["head"],
                "base_sha": bound["base"], "merge_base_sha": bound["merge_base"]}
    return {"decision": "validation-candidate", "reason": "trusted_software_paths",
            "merge_base_sha": bound["merge_base"], "pending": [],
            "review_status": review_status,
            "dispatch": {**identity, "presets": ["vm-typecheck", "vm-unit"],
                         "executor": "operator_vm_runner", "network": "none",
                         "credentials": "none"}}


def process(row, cfg, gh, reviewer=None):
    _delivery, number, event_head, event_base = row
    policy_sha = cfg["pinned_main_sha"]
    policy_data = policy.load_policy(policy_sha)
    policy.verify_fresh_main(policy_sha, gh.request)
    snapshot = policy.fetch_snapshot(number, gh.request)
    bound = policy.materialize(snapshot, policy.REPO, number, policy_data)
    require(bound["head"] == event_head and bound["base"] == event_base, "stale_delivery")
    fresh_identity(gh, policy_sha, number, event_head, event_base)
    early, early_reason, _presets, pending = policy.route(bound["files"], policy_data, False, None)
    if early == "static-review-only" and early_reason != "reviewer_unavailable":
        return {"decision": early, "reason": early_reason,
                "merge_base_sha": bound["merge_base"], "pending": pending}
    if cfg.get("reviewer_backend", "disabled") == "disabled":
        fresh_identity(gh, policy_sha, number, event_head, event_base)
        return candidate(bound, cfg, number, "manual_required")
    content = complete_content(gh, bound)
    signal = (reviewer or subscription_review)(cfg, policy_data, content)
    fresh_identity(gh, policy_sha, number, event_head, event_base)
    decision, reason, _presets, pending = policy.route(bound["files"], policy_data, True, signal)
    if decision == "validation-candidate":
        return candidate(bound, cfg, number, "reviewed_low")
    return {"decision": decision, "reason": reason,
            "merge_base_sha": bound["merge_base"], "pending": pending}


def run_worker(cfg):
    require(cfg["enabled"] is True, "service_disabled")
    with database(Path(cfg["state_dir"]) / "queue.sqlite3") as con:
        row = claim(con)
        if row is None:
            return {"status": "empty"}
        try:
            gh = GitHub(cfg)
            result = process(row, cfg, gh)
        except Exception as error:
            result = {"decision": "defer", "reason": error.code if isinstance(error, policy.Closed) else "worker_failed", "pending": []}
        finish(con, row, cfg["pinned_main_sha"], result)
        output = {"repository": policy.REPO, "pr": row[1], "head_sha": row[2], "base_sha": row[3],
                  "policy_sha": cfg["pinned_main_sha"], **result}
        if result.get("pending") == ["hardware-maintainer"]:
            output["manual_handoff"] = {"repository": policy.REPO, "pr": row[1],
                "policy_sha": cfg["pinned_main_sha"], "head_sha": row[2], "base_sha": row[3],
                "merge_base_sha": result["merge_base_sha"], "kind": "hardware-maintainer",
                "status": "open-pending", "execution": "disabled"}
        return output


def accept_validation(cfg, receipt_path, gh=None):
    require(cfg["enabled"] is True and cfg["validation_enabled"] is True,
            "validation_disabled")
    receipt_path = Path(receipt_path)
    trusted_dir = Path(cfg["runner_receipt_dir"])
    directory_info = trusted_dir.stat()
    require(stat.S_ISDIR(directory_info.st_mode)
            and directory_info.st_mode & 0o077 == 0
            and not receipt_path.is_symlink()
            and receipt_path.resolve().parent == trusted_dir.resolve(),
            "untrusted_receipt_path")
    info = receipt_path.stat()
    require(stat.S_ISREG(info.st_mode) and info.st_uid == directory_info.st_uid
            and info.st_mode & 0o077 == 0 and info.st_size <= 4096,
            "invalid_receipt")
    receipt = json.loads(receipt_path.read_text())
    identity = receipt.get("identity", {})
    policy.exact(identity, IDENTITY)
    require(identity["repository"] == policy.REPO
            and identity["policy_sha"] == cfg["pinned_main_sha"], "validation_identity_mismatch")
    import vm_runner
    import validation
    manifest = vm_runner.load_manifest(cfg["validation_manifest_file"])
    require(manifest["main_sha"] == identity["policy_sha"], "policy_changed")
    validation.verify_receipt(receipt, identity, manifest["harness_sha256"],
                              manifest["image_fingerprint"], manifest["bundle_sha256"])
    with database(Path(cfg["state_dir"]) / "queue.sqlite3") as con:
        candidate_row = con.execute(
            """SELECT 1 FROM audit WHERE pr=? AND head=? AND base=? AND merge_base=?
               AND policy=? AND decision='validation-candidate' LIMIT 1""",
            (identity["pr"], identity["head_sha"], identity["base_sha"],
             identity["merge_base_sha"], identity["policy_sha"])).fetchone()
        require(candidate_row is not None, "missing_dispatch")
        gh = gh or GitHub(cfg)
        policy_data = policy.load_policy(identity["policy_sha"])
        fresh_identity(gh, identity["policy_sha"], identity["pr"],
                       identity["head_sha"], identity["base_sha"])
        snapshot = policy.fetch_snapshot(identity["pr"], gh.request)
        bound = policy.materialize(snapshot, policy.REPO, identity["pr"], policy_data)
        require((bound["head"], bound["base"], bound["merge_base"]) ==
                (identity["head_sha"], identity["base_sha"], identity["merge_base_sha"]),
                "stale_delivery")
        fresh_identity(gh, identity["policy_sha"], identity["pr"],
                       identity["head_sha"], identity["base_sha"])
        con.execute("BEGIN IMMEDIATE")
        try:
            old = con.execute(
                "SELECT pr,head,base,merge_base,policy FROM validations WHERE run_id=?",
                (receipt["run_id"],)).fetchone()
            if old is not None:
                require(old == (identity["pr"], identity["head_sha"], identity["base_sha"],
                                identity["merge_base_sha"], identity["policy_sha"]),
                        "receipt_conflict")
            if old is None:
                con.execute("INSERT INTO validations VALUES (?,?,?,?,?,?,?)",
                            (receipt["run_id"], identity["pr"], identity["head_sha"],
                             identity["base_sha"], identity["merge_base_sha"],
                             identity["policy_sha"], int(time.time())))
                con.execute(
                    """INSERT INTO audit(delivery,pr,head,base,merge_base,policy,decision,
                       reason,pending,created) VALUES (?,?,?,?,?,?,?,?,?,?)""",
                    (receipt["run_id"], identity["pr"], identity["head_sha"],
                     identity["base_sha"], identity["merge_base_sha"],
                     identity["policy_sha"], "static-review-only",
                     "vm_validated_review_pending", "[]", int(time.time())))
            con.execute("COMMIT")
        except BaseException:
            con.execute("ROLLBACK")
            raise
    return {"repository": policy.REPO, "pr": identity["pr"],
            "head_sha": identity["head_sha"], "base_sha": identity["base_sha"],
            "merge_base_sha": identity["merge_base_sha"], "policy_sha": identity["policy_sha"],
            "decision": "static-review-only", "reason": "vm_validated_review_pending",
            "run_id": receipt["run_id"], "duplicate": old is not None}


def serve(cfg):
    require(cfg["enabled"] is True, "service_disabled")
    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            if self.path != "/github/webhook":
                self.send_error(404)
                return
            length = self.headers.get("Content-Length", "")
            if not length.isdecimal() or int(length) > MAX_EVENT:
                self.send_error(413)
                return
            try:
                event = webhook(self.headers, self.rfile.read(int(length)), cfg)
                with database(Path(cfg["state_dir"]) / "queue.sqlite3") as con:
                    enqueue(con, event)
            except (policy.Closed, ValueError, OSError, sqlite3.Error):
                self.send_error(400)
                return
            self.send_response(202)
            self.end_headers()
        def log_message(self, _format, *_args):
            pass
    ThreadingHTTPServer(("127.0.0.1", 8787), Handler).serve_forever()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("serve", "work-once", "accept-validation"))
    parser.add_argument("--receipt", type=Path)
    parser.add_argument("--config", required=True, type=Path)
    args = parser.parse_args()
    try:
        cfg = config(args.config)
        if args.command == "serve":
            serve(cfg)
        elif args.command == "accept-validation":
            require(args.receipt is not None, "receipt_required")
            print(json.dumps(accept_validation(cfg, args.receipt), sort_keys=True))
        else:
            print(json.dumps(run_worker(cfg), sort_keys=True))
        return 0
    except (policy.Closed, OSError, ValueError, sqlite3.Error) as error:
        reason = error.code if isinstance(error, policy.Closed) else "service_failed"
        print(json.dumps({"status": "defer", "reason": reason}))
        return 2


if __name__ == "__main__":
    sys.exit(main())
