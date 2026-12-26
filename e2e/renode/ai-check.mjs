// Run a reviewed copy outside PR worktrees. No token, session cookie or
// authenticated browser profile is passed to Playwright.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { open } from "node:fs/promises";
import { constants } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";

const endpoint =
  "https://dya-studio-dev.cormoran707.workers.dev/api/settings-ai/check";

async function credentials() {
  if (process.platform === "darwin")
    return JSON.parse(
      execFileSync(
        "/usr/bin/security",
        [
          "find-generic-password",
          "-a",
          "dev",
          "-s",
          "dya-studio-ai-check",
          "-w",
        ],
        { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
      ),
    );
  const file = await open(
    join(homedir(), ".config/dya-studio/ai-check.json"),
    constants.O_RDONLY | constants.O_NOFOLLOW,
  );
  try {
    const stat = await file.stat();
    assert(
      stat.isFile() &&
        stat.uid === process.getuid() &&
        (stat.mode & 0o077) === 0,
      "Need private credentials",
    );
    return JSON.parse(await file.readFile("utf8"));
  } finally {
    await file.close();
  }
}

async function getReport() {
  const send = (headers) =>
    fetch(endpoint, {
      method: "POST",
      redirect: "manual",
      headers,
      signal: AbortSignal.timeout(15000),
    });
  const anonymous = await send({});
  assert.equal(anonymous.status, 403, "Anonymous request should be denied");
  await anonymous.body?.cancel();
  const { id, secret } = await credentials().catch(() => {
    throw Error("Missing or invalid check credentials");
  });
  assert(id && secret, "Missing service token");
  const res = await send({
    "CF-Access-Client-Id": id,
    "CF-Access-Client-Secret": secret,
  });
  assert.equal(res.status, 200, "Check Access credentials and dev deployment");
  assert(res.headers.get("cache-control")?.includes("no-store"));
  assert(res.headers.get("content-type")?.startsWith("text/html"));
  return {
    body: await res.text(),
    headers: {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy":
        res.headers.get("content-security-policy") ?? "",
    },
  };
}

export async function inspect(report) {
  const browser = await chromium.launch();
  try {
    for (const [colorScheme, width] of [
      ["light", 1280],
      ["dark", 390],
    ]) {
      const page = await browser.newPage({
        colorScheme,
        viewport: { width, height: 800 },
        serviceWorkers: "block",
      });
      await page.route("**/*", (route) =>
        route.request().url() === endpoint
          ? route.fulfill(report)
          : route.abort(),
      );
      await page.goto(endpoint);
      const tables = page.locator("table");
      assert.equal(await tables.count(), 3);
      const rows = async (i) =>
        tables
          .nth(i)
          .locator("tbody tr")
          .evaluateAll((list) =>
            list.map((row) => Array.from(row.cells, (c) => c.textContent)),
          );
      assert.deepEqual(await rows(0), [["Studio", "4", "2", "40", "12"]]);
      assert.deepEqual(
        (await rows(1)).sort(),
        ["Check A", "Check B"].map((name) => [name, "2", "1", "20", "6"]),
      );
      const users = await rows(2);
      assert.equal(users.length, 1);
      assert.match(users[0][0], /^[0-9a-f-]{36}$/);
      assert.deepEqual(users[0].slice(1), ["4", "2", "40", "12"]);
      const details = page.locator("details");
      assert.equal(await details.count(), 2);
      for (const item of await details.all())
        await item.locator("summary").click();
      const shared = details.filter({ hasText: "Check A" });
      assert.deepEqual(await shared.locator("pre").allTextContents(), [
        "shared request",
        "<shared output>",
      ]);
      assert(
        (await details.filter({ hasText: "Check B" }).innerText()).includes(
          "詳細なし",
        ),
      );
      assert(!/private (request|output)|"reply":"success"/.test(report.body));
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      assert(await page.locator("h1").isVisible());
      console.log(colorScheme, width, "OK");
      await page.close();
    }
  } finally {
    await browser.close();
  }
}

if (import.meta.main) await inspect(await getReport());
