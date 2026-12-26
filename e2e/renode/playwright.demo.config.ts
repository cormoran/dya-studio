import { defineConfig } from "@playwright/test";
const port = Number(process.env.SERVE_PORT ?? 4175);
export default defineConfig({
  testDir: "./demo",
  timeout: 45000,
  workers: 1,
  retries: 0,
  outputDir: "test-results/demo",
  reporter: [
    ["list"],
    ["html", { open: "never", outputFolder: "playwright-report/demo" }],
    ["./timeline.ts"],
  ],
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    locale: "en-US",
    viewport: { width: 1440, height: 1000 },
    contextOptions: { reducedMotion: "reduce" },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "off",
  },
  webServer: {
    command: "node serve.mjs",
    port,
    reuseExistingServer: false,
    env: {
      SERVE_PORT: String(port),
      DIST_DIR: process.env.DIST_DIR || "../../dist",
    },
  },
});
