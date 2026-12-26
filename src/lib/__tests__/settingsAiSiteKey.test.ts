import { settingsAiSiteKey } from "../settingsAiSiteKey";

const release = "https://studio.dya.cormoran.works";
const dev = "https://dya-studio-dev.cormoran707.workers.dev";

test("the public key is optional and scoped to the matching build and origin", () => {
  expect(settingsAiSiteKey(release, null, "dev")).toBe("");
  expect(settingsAiSiteKey(release, null, "dev", "  ")).toBe("");
  expect(settingsAiSiteKey(release, null, "dev", "prod")).toBe("prod");
  expect(settingsAiSiteKey(dev, "Dev", "dev", "prod")).toBe("dev");
  expect(settingsAiSiteKey(dev, "Dev", undefined, "prod")).toBe("");
  expect(settingsAiSiteKey(dev, null, "dev", "prod")).toBe("");
  expect(settingsAiSiteKey(release, "Dev", "dev", "prod")).toBe("");
  expect(settingsAiSiteKey(release, "PullRequest", "dev", "prod")).toBe("");
  for (const origin of [
    undefined,
    "null",
    "http://localhost:5173",
    "https://abc-dya-studio.example.workers.dev",
    release + ".example.org",
  ]) {
    expect(settingsAiSiteKey(origin, null, "dev", "prod")).toBe("");
  }
});

test("only immutable approved PR hostnames select the dev widget", () => {
  const pr = "https://abcd1234-dya-studio-pr.cormoran707.workers.dev";
  expect(settingsAiSiteKey(pr, "PullRequest", "dev")).toBe("dev");
  expect(settingsAiSiteKey(pr, "Dev", "dev")).toBe("");
  for (const url of [
    dev,
    pr + ".example.org",
    pr.replace("abcd1234-", ""),
    pr.replace("abcd1234", "feature"),
    pr.replace("-pr.", "-dev."),
  ])
    expect(settingsAiSiteKey(url, "PullRequest", "dev")).toBe("");
});
