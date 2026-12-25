"""Exercise the workflow shell with real spec paths and a stub Renode process."""

import os
from pathlib import Path
import subprocess
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[2]


class PerBootMatrix(unittest.TestCase):
    def run_loop(self, shard, total, peripheral="", status=0):
        with tempfile.TemporaryDirectory() as tmp:
            work = Path(tmp)
            (work / "tests").symlink_to(ROOT / "tests")
            (work / "run-local.sh").write_text('echo "$2" >> calls\nexit "$STATUS"\n')
            result = subprocess.run(
                [
                    "bash",
                    ROOT / "run-per-boot.sh",
                    "fw.elf",
                    str(shard),
                    str(total),
                    "tests/common",
                    "tests/dya2",
                ],
                cwd=work,
                env=dict(
                    os.environ, DYA2_PERIPHERAL_ELF=peripheral, STATUS=str(status)
                ),
                capture_output=True,
                text=True,
            )
            self.assertEqual(result.returncode, int(status != 0), result.stderr)
            return (work / "calls").read_text().splitlines()

    def test_shards_cover_unsharded_suite_once(self):
        all_specs = self.run_loop(1, 1)
        self.assertIn("tests/common/connect.spec.ts", all_specs)
        self.assertEqual(self.run_loop(1, 2), all_specs[::2])
        self.assertEqual(self.run_loop(2, 2), all_specs[1::2])

    def test_split_startup_failure_stops_after_harness_retries(self):
        self.assertEqual(
            self.run_loop(1, 1, "left.elf", 75), ["tests/common/connect.spec.ts"]
        )

    def test_browser_failures_are_retried_and_still_fail(self):
        specs = self.run_loop(1, 1)
        self.assertEqual(
            self.run_loop(1, 1, "left.elf", 1), [s for s in specs for _ in range(2)]
        )
