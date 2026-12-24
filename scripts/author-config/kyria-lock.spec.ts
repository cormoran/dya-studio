import { expect, test } from "@playwright/test";
import { connect, DEVICE_NAME } from "../support/connect";

// SESSION-008 and SESSION-010. The stock dongle needs the wireless halves
// for a physical unlock. Stop at the prompt and never claim an edited layout.
test("Halcyon Kyria dongle requests unlock and accepts Cancel", async ({
  page,
}) => {
  test.setTimeout(180_000);
  expect(DEVICE_NAME).toBe("Halcyon Kyria");
  await connect(page);
  await page.getByRole("tab", { name: "Keymap" }).click();
  const prompt = page.getByRole("dialog", { name: "Keyboard Unlock Required" });
  await expect(prompt).toBeVisible({ timeout: 60_000 });
  await prompt.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(prompt).toBeHidden();
  await expect(page.locator("header").getByText(DEVICE_NAME)).toBeVisible();
});
