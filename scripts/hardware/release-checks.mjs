import assert from "node:assert/strict";

// The risk profile prioritizes further testing. Every release needs this set.
export const requiredDeviceChecks = {
  usb: "USB connection, save, reset, reconnect and read back",
  ble: "BLE connection, save, reset, reconnect and read back",
  split:
    "Both halves connected, settings synchronized and verified after restart",
};

export function validateSuccess(input, release) {
  assert.equal(input.restored, "true", "Missing restoration confirmation");
  if (!release) return;
  for (const [key, description] of Object.entries(requiredDeviceChecks)) {
    assert.equal(input[key], "true", "Missing release check: " + description);
  }
}
