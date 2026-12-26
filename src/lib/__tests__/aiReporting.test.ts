import { shareErrors, reportKey, reportingHeaders } from "../aiReporting";
test("default on, stable browser id and opt-out even across open tabs", () => {
  localStorage.clear();
  expect(shareErrors()).toBe(true);
  const first = reportingHeaders("日本語", true);
  expect(first["x-ai-error-details"]).toBe("1");
  expect(decodeURIComponent(first["x-ai-keyboard"])).toBe("日本語");
  expect(first["x-ai-visitor"]).toHaveLength(36);
  localStorage.setItem(reportKey, "OFF");
  expect(shareErrors()).toBe(false);
  expect(reportingHeaders("Other", true)).toMatchObject({
    "x-ai-visitor": first["x-ai-visitor"],
    "x-ai-error-details": "0",
  });
  localStorage.clear();
});
