import hashlib
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

import policy
import vm_runner


class RunnerTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        subprocess.run(["git", "-C", str(self.root), "init", "-q"], check=True)
        subprocess.run(["git", "-C", str(self.root), "config", "user.name", "Test"], check=True)
        subprocess.run(["git", "-C", str(self.root), "config", "user.email", "test@example.invalid"], check=True)
        (self.root / "package-lock.json").write_text('{"lockfileVersion":3}')
        (self.root / "src").mkdir()
        (self.root / "src" / "safe.ts").write_text("export const x = 1;")
        subprocess.run(["git", "-C", str(self.root), "add", "."], check=True)
        subprocess.run(["git", "-C", str(self.root), "commit", "-qm", "trusted"], check=True)
        self.sha = subprocess.check_output(["git", "-C", str(self.root), "rev-parse", "HEAD"],
                                           text=True).strip()
        self.identity = {"repository": policy.REPO, "pr": 0,
                         "policy_sha": self.sha, "head_sha": self.sha,
                         "base_sha": self.sha, "merge_base_sha": self.sha}
        self.manifest = {"main_sha": self.sha, "lock_sha256": hashlib.sha256(
            (self.root / "package-lock.json").read_bytes()).hexdigest()}

    def test_git_identity_and_bounded_archive(self):
        vm_runner.verify_identity(self.identity, self.manifest, self.root)
        archive = self.root / "source.tar"
        self.assertEqual(len(vm_runner.source_archive(self.root, self.sha, archive)), 64)
        moved = {**self.identity, "merge_base_sha": "f" * 40}
        with self.assertRaises(policy.Closed):
            vm_runner.verify_identity(moved, self.manifest, self.root)
        wrong_lock = {**self.manifest, "lock_sha256": "f" * 64}
        with self.assertRaises(policy.Closed) as error:
            vm_runner.verify_identity(self.identity, wrong_lock, self.root)
        self.assertEqual(error.exception.code, "lockfile_changed")

    def test_archive_includes_export_ignored_files(self):
        (self.root / ".gitattributes").write_text("src/safe.ts export-ignore\n")
        subprocess.run(["git", "-C", str(self.root), "add", ".gitattributes"], check=True)
        subprocess.run(["git", "-C", str(self.root), "commit", "-qm", "attributes"], check=True)
        head = subprocess.check_output(["git", "-C", str(self.root), "rev-parse", "HEAD"],
                                       text=True).strip()
        archive = self.root / "full.tar"
        vm_runner.source_archive(self.root, head, archive)
        import tarfile
        with tarfile.open(archive) as stream:
            self.assertIn("src/safe.ts", stream.getnames())

    def test_archive_rejects_runtime_override(self):
        (self.root / "node").write_text("hostile")
        subprocess.run(["git", "-C", str(self.root), "add", "node"], check=True)
        subprocess.run(["git", "-C", str(self.root), "commit", "-qm", "runtime override"], check=True)
        head = subprocess.check_output(["git", "-C", str(self.root), "rev-parse", "HEAD"],
                                       text=True).strip()
        with self.assertRaises(policy.Closed) as error:
            vm_runner.source_archive(self.root, head, self.root / "bad.tar")
        self.assertEqual(error.exception.code, "unsafe_source_archive")

    def test_archive_rejects_symlink(self):
        (self.root / "src" / "outside").symlink_to("/etc/passwd")
        subprocess.run(["git", "-C", str(self.root), "add", "src/outside"], check=True)
        subprocess.run(["git", "-C", str(self.root), "commit", "-qm", "link"], check=True)
        head = subprocess.check_output(["git", "-C", str(self.root), "rev-parse", "HEAD"],
                                       text=True).strip()
        with self.assertRaises(policy.Closed) as error:
            vm_runner.source_archive(self.root, head, self.root / "bad-link.tar")
        self.assertEqual(error.exception.code, "unsafe_source_archive")

    def test_output_and_wall_guards(self):
        with self.assertRaises(policy.Closed) as error:
            vm_runner.limited_command((sys.executable, "-c", "print('x'*100000)"),
                                      timeout=5, output_cap=128)
        self.assertEqual(error.exception.code, "vm_output_over_limit")
        with self.assertRaises(policy.Closed) as error:
            vm_runner.limited_command((sys.executable, "-c", "import time;time.sleep(5)"),
                                      timeout=1)
        self.assertEqual(error.exception.code, "vm_timeout")

    def test_host_devices_are_authoritative(self):
        info = {"type": "virtual-machine",
                "expanded_devices": {"root": {"type": "disk", "path": "/",
                                               "pool": "default", "size": "8GiB"}},
                "expanded_config": {"limits.cpu": "1", "limits.memory": "2GiB",
                                    "limits.processes": "256"}}
        with patch.object(vm_runner, "lxc_instance", return_value=info):
            vm_runner.verify_vm("fixed")
        info["expanded_devices"]["eth0"] = {"type": "nic"}
        with patch.object(vm_runner, "lxc_instance", return_value=info):
            with self.assertRaises(policy.Closed) as error:
                vm_runner.verify_vm("fixed")
            self.assertEqual(error.exception.code, "vm_devices_unverified")


if __name__ == "__main__":
    unittest.main()
