import { expect, test } from "@playwright/test";
import { connect } from "../support/connect";

test("The author firmware connects and returns a keymap", async ({ page }) => {
  await connect(page);
  await page.getByRole("tab", { name: "Keymap" }).click();
  await expect(
    page.getByRole("button", { name: /^Key position \d+:/ }).first(),
  ).toBeVisible({ timeout: 60_000 });
});
