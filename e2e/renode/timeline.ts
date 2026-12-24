import type {
  Reporter,
  TestCase,
  TestResult,
  FullResult,
} from "@playwright/test/reporter";
import {
  readdirSync,
  unlinkSync,
  copyFileSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
} from "node:fs";
import { join } from "node:path";

type Entry = {
  title: string;
  outcome: TestResult["status"];
  duration: number;
  video: string | null;
  steps: { title: string; failed: boolean; ms: number }[];
};

// Separate from the raw Playwright report: no console, traces, error text or device identifiers.
export default class Timeline implements Reporter {
  entries: Entry[] = [];
  dir = join(import.meta.dirname, "playwright-report", "timeline");
  onBegin() {
    mkdirSync(this.dir, { recursive: true });
    for (const file of readdirSync(this.dir)) {
      if (/^clip-\d+\.webm$/.test(file)) unlinkSync(join(this.dir, file));
    }
  }
  onTestEnd(test: TestCase, result: TestResult) {
    const recording = result.attachments.find(
      (a) => a.name === "video" && a.path,
    );
    const video = recording ? "clip-" + this.entries.length + ".webm" : null;
    if (video && recording?.path)
      copyFileSync(recording.path, join(this.dir, video));
    this.entries.push({
      title: test.title,
      outcome: result.status,
      duration: result.duration,
      video,
      steps: result.steps
        .filter((step) => step.category === "test.step")
        .map((step) => ({
          title: step.title,
          failed: Boolean(step.error),
          ms: Math.max(
            0,
            step.startTime.getTime() - result.startTime.getTime(),
          ),
        })),
    });
  }
  onEnd(result: FullResult) {
    const data = JSON.stringify({
      started: result.startTime.toISOString(),
      outcome: result.status,
      entries: this.entries,
    });
    writeFileSync(join(this.dir, "summary.json"), data);
    const template = readFileSync(
      join(import.meta.dirname, "timeline.html"),
      "utf8",
    );
    writeFileSync(
      join(this.dir, "index.html"),
      template.replace('"__REPORT__"', () => data.replaceAll("<", "\\u003c")),
    );
  }
}
