import assert from "node:assert/strict";

// Only the dedicated, disposable DYA2 Studio Test image. The trusted runner
// owns the exclusive lease, native chooser and the full recovery image.
// No host-specific identifiers or connection settings belong in this contract.
export type Sample = {
  device: string;
  transport: "usb";
  revision: string;
  imageSha256: string;
  layer: string;
  bindings: string[];
  dirty: boolean;
  unlocked: boolean;
};

export type Fixture = {
  // Each call must verify lease ownership and enforce its own finite deadline.
  verifyLeaseAndBackup(): Promise<boolean>;
  // Read the visible Base keymap. Reload must finish before returning.
  readBase(reload: boolean): Promise<Sample>;
  selectKey(position: 0, key: "A" | "F"): Promise<void>;
  saveAndObserveSaved(): Promise<boolean>;
  // Click Debug Tool / Reboot, observe USB disappear and return, then
  // reconnect the same fixture. A reload alone must return false.
  rebootAndReconnect(): Promise<boolean>;
  // Always executed under the original lease, including after a lost connection.
  // Compare before restoring. Only restore a verified device under its lease.
  // When false, leave the untouched keymap alone. Image restoration belongs
  // to the outer lease owner, including when the test fails before preflight.
  restoreAndVerify(editAttempted: boolean): Promise<boolean>;
};

export async function checkFixture(
  fixture: Fixture,
  revision: string,
  imageSha256: string,
  mode: "focused" | "persistence",
) {
  assert(/^[a-f0-9]{40}$/.test(revision));
  assert(/^[a-f0-9]{64}$/.test(imageSha256));
  assert(mode === "focused" || mode === "persistence");
  assert.equal(
    await fixture.verifyLeaseAndBackup(),
    true,
    "Missing exclusive lease or backup",
  );
  const steps: string[] = [];
  let editAttempted = false;
  let baseline: string[] | undefined;
  const read = async (binding: string, dirty: boolean, reload: boolean) => {
    const sample = await fixture.readBase(reload);
    assert(
      sample.device === "DYA2 Studio Test" &&
        sample.layer === "Base" &&
        sample.transport === "usb" &&
        sample.unlocked === true &&
        sample.revision === revision &&
        sample.imageSha256 === imageSha256,
      "Fixture identity mismatch",
    );
    assert.equal(sample.dirty, dirty, "Unexpected pending changes");
    assert(
      Array.isArray(sample.bindings) &&
        sample.bindings.length === 86 &&
        Array.from(sample.bindings).every(
          (v) => typeof v === "string" && v.length > 0,
        ),
      "Incomplete Base keymap",
    );
    if (!baseline) {
      assert(
        sample.bindings.slice(0, 3).join(",") === "A,B,C",
        "Unexpected Base layer",
      );
      baseline = [...sample.bindings];
    }
    assert(
      sample.bindings.every(
        (v, i) => v === (i === 0 ? binding : baseline?.[i]),
      ),
      "Binding readback mismatch",
    );
  };
  try {
    await read("A", false, true);
    steps.push("SESSION-001 · USB fixture baseline");
    if (mode === "persistence") {
      // Restore through Studio too, proving that the inverse change persists.
      for (const key of ["F", "A"] as const) {
        editAttempted = true;
        await fixture.selectKey(0, key);
        await read(key, true, false);
        steps.push("KM-002 · position 0 → " + key);
        assert.equal(
          await fixture.saveAndObserveSaved(),
          true,
          "Save was not confirmed",
        );
        steps.push("KM-007 · saved " + key);
        await read(key, false, true);
        steps.push("KM-009 · read back " + key);
        // Fixture firmware uses a ten-second settings save debounce.
        await new Promise((resolve) => setTimeout(resolve, 12000));
        assert.equal(
          await fixture.rebootAndReconnect(),
          true,
          "Missing reboot or reconnection evidence",
        );
        steps.push("DEBUG-004 · reboot and reconnect");
        await read(key, false, true);
        steps.push("KM-009 · post-reboot " + key);
      }
    } else {
      await read("A", false, true);
      steps.push("KM-009 · unchanged readback");
    }
  } finally {
    assert.equal(
      await fixture.restoreAndVerify(editAttempted),
      true,
      "Fixture restoration is unverified",
    );
  }
  return { revision, imageSha256, mode, steps, restored: true };
}
