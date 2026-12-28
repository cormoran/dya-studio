import { expect, test } from "@playwright/test";
import { connect, step } from "./spec-steps";

test("Keymap · edit, discard and save", async ({ page }) => {
  await connect(page);
  await page.getByRole("tab", { name: "Keymap" }).click();
  const panel = page.locator('[role="tabpanel"][data-state="active"]');
  const binding = (name: string) =>
    panel.getByRole("button", { name: "Key position 9: " + name, exact: true });
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const assertBinding = async (name: string, removed: string) => {
    await expect(binding(name)).toHaveCount(1);
    await expect(binding(name)).toBeVisible();
    await expect(binding(removed)).toHaveCount(0);
    await expect(button("Key position 48: F13")).toBeVisible();
  };
  const edit = async () =>
    step("KM-002", "J → F13", async () => {
      await assertBinding("J", "F13");
      await binding("J").click();
      const dialog = page.getByRole("dialog");
      await dialog.getByPlaceholder("Search keycodes...").fill("F13");
      await dialog.getByRole("button", { name: "F13", exact: true }).click();
      await assertBinding("F13", "J");
      await expect(button("Save")).toBeEnabled();
    });
  await edit();
  for (const accept of [false, true]) {
    await step(
      "KM-008",
      "" + (accept ? "Discard" : "Cancel discard"),
      async () => {
        await button("Reset").click();
        const confirmation = page.waitForEvent("dialog");
        const select = page.getByText("Discard", { exact: true }).click();
        const dialog = await confirmation;
        const type = dialog.type();
        await (accept ? dialog.accept() : dialog.dismiss());
        await select;
        expect(type).toBe("confirm");
        if (accept) await assertBinding("J", "F13");
        else await assertBinding("F13", "J");
      },
    );
  }
  await edit();
  await step("KM-007", "Save in Demo with the KM-035 warning", async () => {
    for (const accept of [false, true]) {
      const confirmation = page.waitForEvent("dialog");
      const save = button("Save").click();
      const dialog = await confirmation;
      const type = dialog.type();
      const message = dialog.message();
      await (accept ? dialog.accept() : dialog.dismiss());
      await save;
      expect(type).toBe("confirm");
      expect(message).toContain("No key is assigned to Studio Unlock.");
      if (!accept) {
        await assertBinding("F13", "J");
        await expect(button("Save")).toBeEnabled();
      }
    }
    await expect(button("Save")).toBeDisabled();
    await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  });
  await step("KM-009", "Reload saved binding", async () => {
    await button("Reload").click();
    await expect(button("Reload")).toBeEnabled();
    await assertBinding("F13", "J");
  });
});
test("Trackball · invert X", async ({ page }) => {
  await connect(page);
  await page.getByRole("tab", { name: "Trackball" }).click();
  const toggle = page
    .locator("div.flex.items-center.justify-between")
    .filter({ has: page.getByText("Invert X Axis", { exact: true }) })
    .getByRole("switch");
  await step("TRACK-007", "Toggle X and restore", async () => {
    await expect(toggle).toBeVisible();
    const original = await toggle.getAttribute("aria-checked");
    expect(["true", "false"]).toContain(original);
    await toggle.click();
    await expect(toggle).toHaveAttribute(
      "aria-checked",
      String(original === "false"),
    );
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", original!);
  });
});
