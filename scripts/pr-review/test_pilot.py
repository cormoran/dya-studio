from concurrent.futures import ThreadPoolExecutor
import copy
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

SPEC = importlib.util.spec_from_file_location("pilot", Path(__file__).with_name("pilot.py"))
pilot = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(pilot)
POLICY = Path(__file__).parents[2] / ".github/pr-review.yml"
A, B, M = "a" * 40, "b" * 40, "c" * 40


def fixture(path="src/App.tsx"):
    pr = {"number": 362, "state": "open", "draft": False, "base": {"sha": B, "ref": "main", "repo": {"full_name": pilot.REPO}}, "head": {"sha": A}, "changed_files": 1}
    file = {"filename": path, "status": "modified", "patch": "@@ -1 +1 @@\n-old\n+new", "additions": 1, "deletions": 1, "changes": 2}
    return {"before": copy.deepcopy(pr), "after": copy.deepcopy(pr), "compare": {"base_commit": {"sha": B}, "merge_base_commit": {"sha": M}, "commits": [{"sha": A}], "total_commits": 1, "files": [copy.deepcopy(file)]}, "file_pages": [[copy.deepcopy(file)]], "review_complete": True, "review_signal": {"uncertainty": "low", "extra_needs": []}}


class PilotTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.old = Path.cwd()
        os.chdir(cls.tmp.name)
        subprocess.run(["git", "init", "-q"], check=True)
        subprocess.run(["git", "config", "user.name", "Pilot"], check=True)
        subprocess.run(["git", "config", "user.email", "pilot@example.invalid"], check=True)
        path = Path(".github/pr-review.yml")
        path.parent.mkdir()
        path.write_bytes(POLICY.read_bytes())
        subprocess.run(["git", "add", "."], check=True)
        subprocess.run(["git", "commit", "-qm", "trusted policy"], check=True)
        cls.sha = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
        subprocess.run(["git", "update-ref", "refs/remotes/origin/main", cls.sha], check=True)

    @classmethod
    def tearDownClass(cls):
        os.chdir(cls.old)
        cls.tmp.cleanup()

    def setUp(self):
        self.state = Path(self.tmp.name) / ("state-" + self.id().replace(".", "-"))

    def plan(self, data):
        return pilot.plan(pilot.REPO, 362, self.sha, data, self.state)

    def assert_closed(self, data, code):
        with self.assertRaises(pilot.Closed) as error:
            self.plan(data)
        self.assertEqual(error.exception.code, code)

    def test_dispatch_contract_and_duplicate(self):
        data = fixture()
        result = self.plan(data)
        self.assertEqual(result["decision"], "validation-candidate")
        self.assertEqual(result["presets"], ["vm-typecheck", "vm-unit"])
        self.assertEqual(result["dispatch"], {"repository": pilot.REPO, "pr": 362, "policy_sha": self.sha, "head_sha": A, "base_sha": B, "merge_base_sha": M, "presets": ["vm-typecheck", "vm-unit"], "executor": "disabled", "max_seconds_per_preset": 600, "network": "none", "credentials": "none"})
        self.assertFalse(result["approval_enabled"] or result["publish_enabled"] or result["duplicate"])
        self.assertTrue(self.plan(data)["duplicate"])
        data["before"]["head"]["sha"] = "d" * 40
        self.assert_closed(data, "pr_changed_during_read")

    def test_missing_reviewer_and_hardware(self):
        data = fixture()
        data["review_complete"] = False
        self.assertEqual(self.plan(data)["reason"], "reviewer_unavailable")
        hardware = fixture("scripts/hardware/fixture.ts")
        self.state = self.state.with_name(self.state.name + "-hardware")
        result = self.plan(hardware)
        self.assertEqual((result["decision"], result["pending"]), ("static-review-only", ["hardware-maintainer"]))
        self.assertNotIn("dispatch", result)
        self.assertEqual(result["manual_handoff"], {"repository": pilot.REPO, "pr": 362, "policy_sha": self.sha, "head_sha": A, "base_sha": B, "merge_base_sha": M, "kind": "hardware-maintainer", "status": "open-pending", "execution": "disabled"})

    def test_model_signal_cannot_grant(self):
        data = fixture("docs/README.md")
        self.assertEqual(self.plan(data)["decision"], "static-review-only")
        data = fixture()
        self.state = self.state.with_name(self.state.name + "-signal")
        data["review_signal"] = {"uncertainty": "low", "extra_needs": ["vm-unit", "arbitrary-command"]}
        self.assertEqual(self.plan(data)["decision"], "defer")

    def test_simultaneous_duplicates(self):
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(self.plan, [fixture(), fixture()]))
        self.assertEqual(sorted(r["duplicate"] for r in results), [False, True])

    def test_incomplete_and_races(self):
        data = fixture()
        data["file_pages"][0][0]["patch"] = "@@ -1 +1 @@\n-old"
        data["compare"]["files"][0]["patch"] = data["file_pages"][0][0]["patch"]
        self.assert_closed(data, "incomplete_diff")
        data = fixture()
        data["after"]["changed_files"] = 2
        self.assert_closed(data, "pr_changed_during_read")
        data = fixture()
        data["compare"]["commits"] = []
        self.assert_closed(data, "compare_mismatch")
        data = fixture()
        data["file_pages"] = [[]]
        self.assert_closed(data, "incomplete_files")
        data = fixture()
        data["file_pages"][0][0]["patch"] = "@@ -1 +1 @@\n-was\n+now"
        self.assert_closed(data, "compare_files_mismatch")
        data = fixture()
        data["compare"]["files"] = []
        self.assert_closed(data, "incomplete_files")

    def test_cli_offline_dry_run(self):
        path = Path(self.tmp.name) / "inert-fixture.json"
        path.write_text(json.dumps(fixture()))
        proc = subprocess.run(["python3", str(Path(__file__).with_name("pilot.py")), "dry-run", "--repo", pilot.REPO, "--pr", "362", "--policy-sha", self.sha, "--fixture", str(path), "--state-dir", str(self.state)], capture_output=True, text=True)
        self.assertEqual(proc.returncode, 0)
        result = json.loads(proc.stdout)
        self.assertEqual(result["decision"], "validation-candidate")
        self.assertFalse(result["duplicate"])
        self.assertNotIn("src/App.tsx", proc.stdout)

    def test_live_main_pin(self):
        old = pilot.api
        try:
            pilot.api = lambda path: {"object": {"sha": "f" * 40}}
            with self.assertRaises(pilot.Closed) as error:
                pilot.verify_fresh_main(self.sha)
            self.assertEqual(error.exception.code, "policy_not_current_main")
            pilot.api = lambda path: {"object": {"sha": self.sha}}
            pilot.verify_fresh_main(self.sha)
        finally:
            pilot.api = old

    def test_policy_and_duplicate_conflict(self):
        with self.assertRaises(pilot.Closed) as error:
            pilot.load_policy("f" * 40)
        self.assertEqual(error.exception.code, "policy_not_on_trusted_main")
        data = fixture()
        self.plan(data)
        saved = next(self.state.iterdir())
        saved.write_text("{}")
        self.assert_closed(data, "duplicate_conflict")
        path = Path(".github/pr-review.yml")
        path.write_text("not yaml")
        subprocess.run(["git", "add", "."], check=True)
        subprocess.run(["git", "commit", "-qm", "malformed"], check=True)
        bad_sha = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
        subprocess.run(["git", "update-ref", "refs/remotes/origin/main", bad_sha], check=True)
        with self.assertRaises(pilot.Closed) as error:
            pilot.load_policy(bad_sha)
        self.assertEqual(error.exception.code, "malformed_policy")
        subprocess.run(["git", "update-ref", "refs/remotes/origin/main", self.sha], check=True)


if __name__ == "__main__":
    unittest.main()
