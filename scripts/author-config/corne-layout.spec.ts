import { expect, test } from "@playwright/test";
import { connect } from "../support/connect";

test("Typeractive Corne reports the official five-column layout", async ({
  page,
}) => {
  await connect(page);
  await page.getByRole("tab", { name: "Keymap" }).click();
  // The author config selects foostan_corne_5col_layout and binds its letter
  // keys to Auto Shift. Counting physical positions does not depend on how
  // those custom behavior bindings are displayed.
  await expect(
    page.getByRole("button", { name: /^Key position \d+:/ }),
  ).toHaveCount(36, { timeout: 60_000 });
});
