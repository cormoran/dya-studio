// The CLI can echo the prompt on stderr. Only expose known failure categories.
const publicErrors = {
  size: "Too much settings data. Try a shorter conversation.",
  service: "AI is temporarily unavailable. Please try again later.",
  verification: "Verification required. Verify and send again.",
  quota: "AI request limit reached. Try again in {{seconds}} seconds.",
  request: "Invalid AI conversation.",
  schema: "Invalid AI response. No operations were accepted.",
  tokens: "AI input token limit exceeded. Reload to start a new conversation.",
} as const;

export type PublicAiError = keyof typeof publicErrors;

// Server-side categories used for local diagnostics.
export type SettingsAiError =
  | PublicAiError
  | "routerConfig"
  | "openrouter"
  | "origin"
  | "missing"
  | "permission"
  | "auth"
  | "limit"
  | "timeout"
  | "network"
  | "cli"
  | "cloudflare"
  | "config";

// This also covers an older server returning a provider-specific reason.
export function aiErrorMessage(
  reason: unknown,
  retryAfter: string | null,
  t: (key: string, params?: Record<string, string>) => string,
) {
  const key =
    typeof reason === "string" && Object.hasOwn(publicErrors, reason)
      ? publicErrors[reason as PublicAiError]
      : publicErrors.service;
  return t(key, {
    seconds: retryAfter && /^\d+$/.test(retryAfter) ? retryAfter : "?",
  });
}

export function codexFailure(
  error: { code?: number | string; killed?: boolean },
  stderr: string,
): SettingsAiError {
  if (error.code === "ENOENT") return "missing";
  if (error.code === "EACCES" || error.code === "EPERM") return "permission";
  if (error.killed) return "timeout";
  // Discard echoed input. Only inspect diagnostic lines from the CLI.
  const diagnostic = stderr
    .split("\n")
    .filter((line) => /^(?:ERROR:|error:|.* ERROR )/.test(line))
    .join("\n");
  if (
    /unauthorized|401|not logged in|refresh token|please (?:sign|log) in/i.test(
      diagnostic,
    )
  )
    return "auth";
  if (/429|usage limit|rate limit|quota/i.test(diagnostic)) return "limit";
  if (
    /connection|error sending request|stream disconnected|network/i.test(
      diagnostic,
    )
  )
    return "network";
  return "cli";
}
