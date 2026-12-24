import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const specs = {
  session: ["modules/device-session", "SESSION-002"],
  edit: ["pages/keymap", "KM-002"],
  save: ["pages/keymap", "KM-007"],
  discard: ["pages/keymap", "KM-008"],
  reload: ["pages/keymap", "KM-009"],
  axis: ["pages/trackball", "TRACK-007"],
} as const;

for (const [file, id] of Object.values(specs)) {
  const doc = readFileSync(
    resolve(import.meta.dirname, "../../../docs/spec", file + ".md"),
    "utf8",
  );
  if (!new RegExp("^\\|\\s*" + id + "\\s*\\|", "m").test(doc))
    throw new Error("Missing spec " + id);
}

async function connect(page: Page) {
  await test.step("SESSION-002 · Connect Demo", async () => {
    await page.addInitScript(() =>
      localStorage.setItem("dya-studio-language", "en"),
    );
    await page.goto("/");
    await page.getByRole("button", { name: "Try Demo Mode" }).click();
    await expect(
      page.getByText("DYA Keyboard (Demo)", { exact: true }),
    ).toBeVisible();
  });
}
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
    test.step("KM-002 · J → F13", async () => {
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
    await test.step(
      "KM-008 · " + (accept ? "Discard" : "Cancel discard"),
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
  await test.step("KM-007 · Save in Demo", async () => {
    await button("Save").click();
    await expect(button("Save")).toBeDisabled();
    await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  });
  await test.step("KM-009 · Reload saved binding", async () => {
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
  await test.step("TRACK-007 · Toggle X and restore", async () => {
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
