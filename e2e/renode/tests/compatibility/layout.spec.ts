import { test, expect } from "@playwright/test";
import { connect } from "../support/connect";

// Use a standard letter. F13 is outside the usage range of upstream
// builds without the extended keyboard report. Other F positions must
// never satisfy the check for the one we changed.
// Use the rendered position for subsequent checks, including restoration.
test("Studio central: read layout, edit, save, reload and restore Q", async ({
  page,
}) => {
  test.setTimeout(300000);
  await connect(page);
  await page.getByRole("tab", { name: "Keymap" }).click();
  const q = page.getByRole("button", { name: /^Key position \d+: Q$/ });
  await expect(q).toHaveCount(1, { timeout: 60000 });
  const name = await q.getAttribute("aria-label");
  if (!name) throw Error("No physical key position");
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const target = (key: string) => button(name.replace(/: Q$/, ": " + key));
  const change = async (from: string, to: string) => {
    await target(from).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Key Press").first()).toBeVisible();
    await dialog.getByPlaceholder("Search keycodes...").fill(to);
    await dialog.getByRole("button", { name: to, exact: true }).click();
    await expect(target(to)).toBeVisible();
  };
  const save = async (key: string) => {
    await button("Save").click();
    await expect(page.getByText("Saved", { exact: true })).toBeVisible();
    await expect(button("Save")).toBeDisabled();
    const reload = button("Reload");
    await reload.click();
    await expect(reload).toBeDisabled();
    await expect(reload).toBeEnabled({ timeout: 90000 });
    await expect(target(key)).toBeVisible();
  };
  await change("Q", "F");
  await button("Reset").click();
  await page.getByText("Discard", { exact: true }).click();
  await expect(target("Q")).toBeVisible();
  await change("Q", "F");
  await save("F");
  await change("F", "Q");
  await save("Q");
});
