import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const specs = {
  "modules/device-session": [
    "SESSION-002",
    "SESSION-003",
    "SESSION-004",
    "SESSION-007",
  ],
  "pages/keymap": ["KM-002", "KM-007", "KM-008", "KM-009"],
  "pages/trackball": ["TRACK-007", "TRACK-013", "TRACK-018"],
  "pages/connection": ["CONN-001", "CONN-002"],
  "pages/settings": ["SET-001", "SET-002", "SET-003"],
} as const;

type SpecId = (typeof specs)[keyof typeof specs][number];
for (const [file, ids] of Object.entries(specs)) {
  const doc = readFileSync(
    resolve(import.meta.dirname, "../../../docs/spec", file + ".md"),
    "utf8",
  );
  for (const id of ids) {
    if (!new RegExp("^\\|\\s*" + id + "\\s*\\|", "m").test(doc))
      throw new Error("Missing spec " + id);
  }
}

export function step(id: SpecId, title: string, action: () => Promise<void>) {
  return test.step(id + " · " + title, action);
}

export const demoName = "DYA Keyboard (Demo)";
export const connectButton = (page: Page) =>
  page.getByRole("button", { name: "Try Demo Mode", exact: true });

export async function connect(page: Page) {
  await step("SESSION-002", "Connect Demo", async () => {
    await page.addInitScript(() =>
      localStorage.setItem("dya-studio-language", "en"),
    );
    await page.goto("/");
    await connectButton(page).click();
    await expect(page.getByText(demoName, { exact: true })).toBeVisible();
  });
}
