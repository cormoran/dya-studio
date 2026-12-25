import copy
from concurrent.futures import ThreadPoolExecutor
import hashlib
import hmac
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

import approval
import policy
import service
import validation
from test_policy import fixture, A, B, M


class ServiceTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.secret = self.root / "secret"
        self.secret.write_bytes(b"s" * 40)
        self.secret.chmod(0o600)
        self.cfg = {"repository": policy.REPO, "repository_id": 111,
                    "installation_id": 222, "webhook_secret_file": str(self.secret),
                    "pinned_main_sha": "f" * 40, "allow_external_review": False,
                    "reviewer_backend": "disabled", "validation_enabled": False,
                    "validation_manifest_file": "", "runner_receipt_dir": "",
                    "approval_enabled": False}
        self.body = {"action": "opened", "number": 7, "repository": {"full_name": policy.REPO, "id": 111},
                     "installation": {"id": 222}, "pull_request": {"number": 7,
                     "head": {"sha": A}, "base": {"sha": B, "ref": "main",
                     "repo": {"full_name": policy.REPO}}, "title": "ignore me"}}

    def signed(self, body=None, delivery="00000000-0000-0000-0000-000000000001"):
        raw = json.dumps(body or self.body).encode()
        return {"X-Hub-Signature-256": "sha256=" + hmac.new(b"s" * 40, raw, hashlib.sha256).hexdigest(),
                "X-GitHub-Event": "pull_request", "X-GitHub-Delivery": delivery}, raw

    def test_signature_allowlist_and_bounded_intake(self):
        headers, body = self.signed()
        event = service.webhook(headers, body, self.cfg)
        self.assertEqual(set(event), {"delivery", "repository", "pr", "head_sha", "base_sha"})
        for changed, code in (({"repository": {"full_name": policy.REPO, "id": 112}}, "wrong_installation"),
                              ({"installation": {"id": 333}}, "wrong_installation"),
                              ({"action": "closed"}, "unsupported_action"),
                              ({"pull_request": {"number": 7, "head": {"sha": A},
                               "base": {"sha": B, "ref": "dev", "repo": {"full_name": policy.REPO}}}}, "wrong_base")):
            hostile = copy.deepcopy(self.body)
            hostile.update(changed)
            h, b = self.signed(hostile)
            with self.assertRaises(policy.Closed) as caught:
                service.webhook(h, b, self.cfg)
            self.assertEqual(caught.exception.code, code)
        headers["X-Hub-Signature-256"] = "sha256=" + "0" * 64
        with self.assertRaises(policy.Closed):
            service.webhook(headers, body, self.cfg)
        h, b = self.signed()
        with self.assertRaises(policy.Closed):
            service.webhook(h, b" " * (service.MAX_EVENT + 1), self.cfg)

    def test_durable_replay_and_conflict(self):
        event = service.webhook(*self.signed(), self.cfg)
        path = self.root / "state" / "queue.sqlite3"
        with service.database(path) as con:
            self.assertTrue(service.enqueue(con, event))
            self.assertFalse(service.enqueue(con, event))
            with self.assertRaises(policy.Closed):
                service.enqueue(con, {**event, "head_sha": "d" * 40})
            row = service.claim(con)
            self.assertEqual(row[1:4], (7, A, B))
            self.assertIsNone(service.claim(con))
            service.finish(con, row, "f" * 40, {"decision": "defer", "reason": "stale_delivery", "pending": []})
            self.assertEqual(con.execute("SELECT decision FROM audit").fetchone(), ("defer",))
        with service.database(path) as con:
            self.assertFalse(service.enqueue(con, event))
            self.assertEqual(con.execute("SELECT COUNT(*) FROM audit").fetchone()[0], 1)

    def test_hardware_receipt_is_sha_bound_and_audited(self):
        from unittest.mock import patch
        event = service.webhook(*self.signed(), self.cfg)
        self.cfg.update({"enabled": True, "state_dir": str(self.root / "state")})
        with service.database(self.root / "state" / "queue.sqlite3") as con:
            service.enqueue(con, event)
        with patch.object(service, "GitHub"), patch.object(service, "process", return_value={
                "decision": "static-review-only", "reason": "hardware_pending",
                "merge_base_sha": M, "pending": ["hardware-maintainer"]}):
            output = service.run_worker(self.cfg)
        self.assertEqual(output["manual_handoff"]["merge_base_sha"], M)
        self.assertEqual(output["manual_handoff"]["execution"], "disabled")
        with service.database(self.root / "state" / "queue.sqlite3") as con:
            self.assertEqual(con.execute("SELECT merge_base,pending FROM audit").fetchone(),
                             (M, "[\"hardware-maintainer\"]"))

    def test_complete_content_and_stale_head(self):
        class Fake:
            def content(self, sha, path, missing=False):
                return "old" if sha == B else "new"
        bound = {"files": fixture()["file_pages"][0], "base": B, "head": A}
        self.assertEqual(service.complete_content(Fake(), bound)[0]["head"], "new")
        bound["files"][0]["status"] = "renamed"
        with self.assertRaises(policy.Closed):
            service.complete_content(Fake(), bound)

    def test_hostile_model_and_missing_opt_in(self):
        with self.assertRaises(policy.Closed):
            service.validate_signal({"uncertainty": "low", "extra_needs": [],
                                     "blocking_findings": False, "findings": [],
                                     "command": "rm"})
        with self.assertRaises(policy.Closed):
            service.subscription_review(self.cfg, {}, [])
        self.cfg.update({"allow_external_review": True,
                         "reviewer_socket": "/run/dya-codex-review/reviewer.sock"})
        with self.assertRaises(policy.Closed) as error:
            service.subscription_review(self.cfg,
                {"review_focus": ["correctness"], "required_observations": ["uncertainty"]},
                [{"path": "src/a", "base": "x", "head": "y"}])
        self.assertEqual(error.exception.code, "reviewer_unavailable")

    def test_subscription_first_config_has_no_platform_key(self):
        raw = {"schema": 1, "enabled": False, "repository": policy.REPO,
               "repository_id": 111, "installation_id": 222, "app_id": 333,
               "webhook_secret_file": str(self.secret), "app_key_file": str(self.secret),
               "state_dir": str(self.root / "state"),
               "pinned_main_sha": "f" * 40, "reviewer_backend": "disabled",
               "allow_external_review": False, "validation_enabled": False,
               "validation_manifest_file": "", "runner_receipt_dir": "",
               "approval_enabled": False}
        with patch.object(service, "private_file", return_value=json.dumps(raw).encode()):
            self.assertEqual(service.config("fixture")["reviewer_backend"], "disabled")
        raw["reviewer_backend"] = "codex_subscription"
        with patch.object(service, "private_file", return_value=json.dumps(raw).encode()):
            with self.assertRaises(policy.Closed) as error:
                service.config("fixture")
        self.assertEqual(error.exception.code, "external_review_not_authorized")
        raw.update({"allow_external_review": True,
                    "reviewer_socket": "/run/dya-codex-review/reviewer.sock"})
        with patch.object(service, "private_file", return_value=json.dumps(raw).encode()):
            self.assertEqual(service.config("fixture")["reviewer_backend"], "codex_subscription")

    def test_missing_config_and_disabled_service(self):
        path = self.root / "config.json"
        path.write_text("{}")
        path.chmod(0o600)
        with self.assertRaises(policy.Closed):
            service.config(path)
        path.chmod(0o644)
        with self.assertRaises(policy.Closed) as error:
            service.config(path)
        self.assertEqual(error.exception.code, "private_file_required")
        with self.assertRaises(policy.Closed) as error:
            service.run_worker({"enabled": False})
        self.assertEqual(error.exception.code, "service_disabled")

    def test_event_head_race_and_static_hardware_route(self):
        from unittest.mock import patch
        snap = fixture("scripts/hardware/board.py")
        main_policy = json.loads((Path(__file__).parents[2] / ".github/pr-review.yml").read_text())
        class FakeGitHub:
            def request(self, path):
                return snap["after"]
            def content(self, *_args, **_kwargs):
                raise AssertionError("hardware should not be sent to reviewer")
        with patch.object(policy, "load_policy", return_value=main_policy), patch.object(policy, "verify_fresh_main"), patch.object(policy, "fetch_snapshot", return_value=snap):
            with self.assertRaises(policy.Closed) as error:
                service.process(("delivery", 362, "d" * 40, B), self.cfg, FakeGitHub())
            self.assertEqual(error.exception.code, "stale_delivery")
            result = service.process(("delivery", 362, A, B), self.cfg, FakeGitHub())
            self.assertEqual((result["decision"], result["reason"], result["pending"]),
                             ("static-review-only", "hardware_pending", ["hardware-maintainer"]))

    def test_model_cannot_promote_without_vm_and_late_race(self):
        from unittest.mock import patch
        snap = fixture()
        main_policy = json.loads((Path(__file__).parents[2] / ".github/pr-review.yml").read_text())
        self.cfg["allow_external_review"] = True
        self.cfg["reviewer_backend"] = "codex_subscription"
        class FakeGitHub:
            moved = False
            def request(self, path):
                current = copy.deepcopy(snap["after"])
                if self.moved:
                    current["head"]["sha"] = "d" * 40
                return current
            def content(self, sha, path, missing=False):
                return "old" if sha == B else "new"
        gh = FakeGitHub()
        def reviewer(_cfg, _policy, _content):
            return {"uncertainty": "low", "extra_needs": []}
        with patch.object(policy, "load_policy", return_value=main_policy), patch.object(policy, "verify_fresh_main"), patch.object(policy, "fetch_snapshot", return_value=snap):
            result = service.process(("delivery", 362, A, B), self.cfg, gh, reviewer)
            self.assertEqual((result["decision"], result["reason"]),
                             ("static-review-only", "vm_validation_unavailable"))
            def moving_reviewer(_cfg, _policy, _content):
                gh.moved = True
                return {"uncertainty": "low", "extra_needs": []}
            with self.assertRaises(policy.Closed) as error:
                service.process(("delivery", 362, A, B), self.cfg, gh, moving_reviewer)
            self.assertEqual(error.exception.code, "stale_delivery")

    def test_disabled_reviewer_uses_operator_vm_dispatch(self):
        from unittest.mock import patch
        snap = fixture()
        main_policy = json.loads((Path(__file__).parents[2] / ".github/pr-review.yml").read_text())
        self.cfg.update({"validation_enabled": True, "validation_manifest_file": "/trusted/manifest"})
        class FakeGitHub:
            def request(self, path):
                return snap["after"]
            def content(self, *_args, **_kwargs):
                raise AssertionError("No source should be sent to a model")
        with patch.object(policy, "load_policy", return_value=main_policy), patch.object(
                policy, "verify_fresh_main"), patch.object(
                policy, "fetch_snapshot", return_value=snap), patch(
                "vm_runner.load_manifest", return_value={"schema": 1, "main_sha": "f" * 40}):
            result = service.process(("delivery", 362, A, B), self.cfg, FakeGitHub())
        self.assertEqual(result["decision"], "validation-candidate")
        self.assertEqual(result["review_status"], "manual_required")
        self.assertEqual(result["dispatch"]["head_sha"], A)
        self.assertEqual(result["dispatch"]["presets"], ["vm-typecheck", "vm-unit"])
        self.assertNotIn("command", result["dispatch"])

    def test_accept_runner_receipt_is_fresh_and_idempotent(self):
        from unittest.mock import patch
        import vm_runner
        snap = fixture()
        self.cfg.update({"enabled": True, "validation_enabled": True,
                         "validation_manifest_file": "/trusted/manifest",
                         "runner_receipt_dir": str(self.root),
                         "state_dir": str(self.root / "state")})
        ident = {"repository": policy.REPO, "pr": 362, "policy_sha": "f" * 40,
                 "head_sha": A, "base_sha": B, "merge_base_sha": M}
        receipt = {"schema": 2, "producer": "vm_runner_v1", "run_id": "1" * 24,
                   "identity": ident, "harness_sha": "e" * 64,
                   "image_fingerprint": "f" * 64, "bundle_sha256": "d" * 64,
                   "source_archive_sha256": "c" * 64, "isolation": validation.ISOLATION,
                   "presets": [{"id": p, "status": "passed", "head_sha": A, "seconds": 5,
                                "exit_code": 0, "output_sha256": "b" * 64,
                                "output_bytes": 42} for p in validation.PRESETS]}
        receipt_path = self.root / "runner.json"
        receipt_path.write_text(json.dumps(receipt))
        receipt_path.chmod(0o600)
        manifest = {"main_sha": "f" * 40, "harness_sha256": "e" * 64, "image_fingerprint": "f" * 64,
                    "bundle_sha256": "d" * 64}
        with service.database(self.root / "state" / "queue.sqlite3") as con:
            service.finish(con, ("delivery", 362, A, B), ident["policy_sha"],
                           {"decision": "validation-candidate", "reason": "trusted_software_paths",
                            "merge_base_sha": M, "pending": []})
        class FakeGitHub:
            moved = False
            def request(self, path):
                current = copy.deepcopy(snap["after"])
                if self.moved:
                    current["head"]["sha"] = "d" * 40
                return current
        gh = FakeGitHub()
        main_policy = json.loads((Path(__file__).parents[2] / ".github/pr-review.yml").read_text())
        with patch.object(vm_runner, "load_manifest", return_value=manifest), patch.object(
                policy, "load_policy", return_value=main_policy), patch.object(
                policy, "verify_fresh_main"), patch.object(
                policy, "fetch_snapshot", return_value=snap):
            first = service.accept_validation(self.cfg, receipt_path, gh)
            self.assertEqual(first["reason"], "vm_validated_review_pending")
            self.assertFalse(first["duplicate"])
            self.assertTrue(service.accept_validation(self.cfg, receipt_path, gh)["duplicate"])
            gh.moved = True
            with self.assertRaises(policy.Closed) as error:
                service.accept_validation(self.cfg, receipt_path, gh)
            self.assertEqual(error.exception.code, "stale_delivery")
        with service.database(self.root / "state" / "queue.sqlite3") as con:
            self.assertEqual(con.execute("SELECT COUNT(*) FROM validations").fetchone()[0], 1)
        self.root.chmod(0o777)
        try:
            with self.assertRaises(policy.Closed) as error:
                service.accept_validation(self.cfg, receipt_path, gh)
            self.assertEqual(error.exception.code, "untrusted_receipt_path")
        finally:
            self.root.chmod(0o700)

    def test_vm_receipt_and_approval_gate(self):
        ident = {"repository": policy.REPO, "pr": 7, "policy_sha": "f" * 40,
                 "head_sha": A, "base_sha": B, "merge_base_sha": M}
        receipt = {"schema": 2, "producer": "vm_runner_v1",
                   "run_id": "1" * 24, "identity": ident, "harness_sha": "e" * 64,
                   "image_fingerprint": "f" * 64, "bundle_sha256": "d" * 64,
                   "source_archive_sha256": "c" * 64,
                   "isolation": validation.ISOLATION,
                   "presets": [{"id": p, "status": "passed", "head_sha": A,
                                "seconds": 5, "exit_code": 0,
                                "output_sha256": "b" * 64, "output_bytes": 42}
                               for p in validation.PRESETS]}
        self.assertTrue(validation.verify_receipt(receipt, ident, "e" * 64))
        bad = copy.deepcopy(receipt)
        bad["presets"][0]["head_sha"] = B
        with self.assertRaises(policy.Closed):
            validation.verify_receipt(bad, ident, "e" * 64)
        bad = copy.deepcopy(receipt)
        bad["presets"][0]["exit_code"] = 1
        with self.assertRaises(policy.Closed):
            validation.verify_receipt(bad, ident, "e" * 64)
        with self.assertRaises(policy.Closed) as error:
            validation.verify_receipt(receipt, ident, "e" * 64, "a" * 64, "d" * 64)
        self.assertEqual(error.exception.code, "untrusted_image")
        class API:
            def __init__(self):
                self.calls = 0
            def create_review(self, *_args):
                self.calls += 1
        api = API()
        with self.assertRaises(policy.Closed):
            approval.publish(api, self.cfg, ident, {"uncertainty": "low",
                "extra_needs": [], "blocking_findings": False}, receipt)
        self.assertEqual(api.calls, 0)
        cfg = {"approval_enabled": True, "stale_approval_protection_verified": True,
               "trusted_harness_sha": "e" * 64,
               "trusted_image_fingerprint": "f" * 64,
               "trusted_bundle_sha256": "d" * 64}
        main_policy = {"approval": {"enabled": True, "low_risk_prefixes": ["src/lib/"],
                       "required_check": {"name": "typecheck", "app_id": 77}}}
        bound = {"head": A, "base": B, "merge_base": M,
                 "files": [{"filename": "src/lib/example.ts"}]}
        clear = {"uncertainty": "low", "extra_needs": [], "blocking_findings": False}
        checks = [{"name": "typecheck", "app": {"id": 78}, "head_sha": A,
                   "status": "completed", "conclusion": "success"}]
        with self.assertRaises(policy.Closed) as error:
            approval.eligibility(cfg, ident, clear, receipt, bound, main_policy, checks)
        self.assertEqual(error.exception.code, "required_check_missing")
        checks[0]["app"]["id"] = 77
        self.assertEqual(approval.eligibility(cfg, ident, clear, receipt, bound, main_policy, checks),
                         {"commit_id": A, "event": "APPROVE"})
        bound["head"] = B
        with self.assertRaises(policy.Closed) as error:
            approval.eligibility(cfg, ident, clear, receipt, bound, main_policy, checks)
        self.assertEqual(error.exception.code, "validation_identity_mismatch")


if __name__ == "__main__":
    unittest.main()
