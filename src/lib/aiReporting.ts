export const reportKey = "dya-studio:ai-error-details";
const visitorKey = "dya-studio:ai-visitor";

export function shareErrors() {
  try {
    const saved = localStorage.getItem(reportKey);
    return saved === null || saved === "ON";
  } catch {
    return false;
  }
}

export function reportingHeaders(name: string | undefined, enabled: boolean) {
  let visitor = "";
  try {
    visitor = localStorage.getItem(visitorKey) ?? "";
    if (!/^[0-9a-f-]{36}$/.test(visitor)) {
      visitor = crypto.randomUUID();
      localStorage.setItem(visitorKey, visitor);
    }
  } catch {
    // No persistent identity if storage is unavailable.
  }
  return {
    "x-ai-visitor": visitor,
    "x-ai-keyboard": encodeURIComponent(
      Array.from(name ?? "")
        .slice(0, 96)
        .join(""),
    ),
    "x-ai-error-details": enabled && shareErrors() ? "1" : "0",
  };
}
