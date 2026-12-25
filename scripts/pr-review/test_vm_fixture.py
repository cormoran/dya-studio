import unittest

import pilot
import run_vm_fixture as vm


def receipt():
    identity = {"repository": pilot.REPO, "pr": 362, "policy_sha": "a" * 40, "head_sha": "b" * 40, "base_sha": "c" * 40, "merge_base_sha": "d" * 40}
    controller = {**identity, "decision": "validation-candidate", "approval_enabled": False, "publish_enabled": False, "dispatch": {**identity, "executor": "disabled", "presets": ["vm-typecheck", "vm-unit"], "network": "none", "credentials": "none", "max_seconds_per_preset": 600}}
    return {"schema": 1, "source": "offline-inert-fixture", "reviewer": "fake-provider", "controller": controller, "vm_fixture": {"preset": "vm-inert-fixture", "status": "not-run"}}


class VMFixtureTest(unittest.TestCase):
    def test_bound_receipt_accepts_only_fixed_fields(self):
        result = vm.validate_receipt(receipt())
        self.assertEqual(result["identity"]["head_sha"], "b" * 40)
        self.assertFalse(result["approval_enabled"])
        bad = receipt()
        bad["controller"]["dispatch"]["head_sha"] = "e" * 40
        with self.assertRaises(vm.FixtureError):
            vm.validate_receipt(bad)
        bad = receipt()
        bad["vm_fixture"]["preset"] = "vm-typecheck"
        with self.assertRaises(vm.FixtureError):
            vm.validate_receipt(bad)
        bad = receipt()
        bad["controller"]["approval_enabled"] = True
        with self.assertRaises(vm.FixtureError):
            vm.validate_receipt(bad)

if __name__ == "__main__":
    unittest.main()
