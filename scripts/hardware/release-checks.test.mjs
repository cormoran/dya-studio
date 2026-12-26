import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { requiredDeviceChecks, validateSuccess } from "./release-checks.mjs";

const confirmed = { usb: "true", ble: "true", split: "true", restored: "true" };

test("release success requires each transport, split and restoration independently", () => {
  assert.deepEqual(Object.keys(requiredDeviceChecks), ["usb", "ble", "split"]);
  validateSuccess(confirmed, true);
  for (const key of Object.keys(confirmed)) {
    for (const value of [undefined, "false", true, "yes", ""]) {
      assert.throws(() =>
        validateSuccess({ ...confirmed, [key]: value }, true),
      );
    }
  }
});

test("ordinary PRs still require restoration without release attestations", () => {
  validateSuccess({ restored: "true" }, false);
  assert.throws(() => validateSuccess({ restored: "false" }, false));
});

test("each required attestation is opt-in on the result workflow", () => {
  const yaml = readFileSync(
    new URL("../../.github/workflows/hardware-result.yml", import.meta.url),
    "utf8",
  );
  for (const key of Object.keys(confirmed)) {
    assert.match(
      yaml,
      new RegExp(
        `^      ${key}:\\n        description: .*\\n        type: boolean\\n        default: false$`,
        "m",
      ),
    );
  }
});
