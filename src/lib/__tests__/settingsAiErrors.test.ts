import { translate } from "../../i18n/translations";
import {
  aiErrorMessage,
  codexFailure,
  settingsAiErrors,
} from "../settingsAiErrors";

test.each([
  ["ENOENT", "", "missing"],
  ["EPERM", "", "permission"],
  [1, "ERROR: 401 Unauthorized", "auth"],
  [1, "ERROR: usage limit reached", "limit"],
  [1, "ERROR: stream disconnected", "network"],
  [1, 'user\n{"request":"usage limit 401 token secret"}', "cli"],
] as const)("classifies CLI failure %s %s", (code, stderr, reason) => {
  expect(codexFailure({ code }, stderr)).toBe(reason);
});

test("timeout takes priority over transient diagnostics", () => {
  expect(codexFailure({ killed: true }, "ERROR: network")).toBe("timeout");
});

const ja = (key: string, params?: Record<string, string>) =>
  translate("ja", key, params);

test("public chat only shows safe guidance even for legacy or unknown server errors", () => {
  for (const reason of [
    "service",
    "openrouter",
    "cloudflare",
    "routerConfig",
    "origin",
    "missing",
    "config",
    "auth",
    "cli",
    "__proto__",
    "secret from upstream",
    null,
  ]) {
    expect(aiErrorMessage(reason, 502, null, ja)).toBe(
      "現在 AI を利用できません。しばらくしてからもう一度お試しください。",
    );
  }
  expect(aiErrorMessage("quota", 429, "20", ja)).toContain("20 秒後");
  expect(aiErrorMessage("quota", 429, "private data", ja)).not.toContain(
    "private data",
  );
  expect(aiErrorMessage("size", 413, null, ja)).toContain("送信データ");
  expect(ja(settingsAiErrors.openrouter)).toBe(settingsAiErrors.openrouter);
});
test("dev diagnostics identify provider failures for both new and old APIs", () => {
  for (const reason of ["service", "openrouter"]) {
    expect(
      aiErrorMessage(reason, 502, null, (key) => key, settingsAiErrors),
    ).toBe(settingsAiErrors.openrouter + " (HTTP 502)");
  }
});
