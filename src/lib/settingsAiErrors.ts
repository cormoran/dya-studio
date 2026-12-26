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

export const settingsAiErrors = {
  ...publicErrors,
  routerConfig:
    "Set CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_AI_GATEWAY_ID and either CLOUDFLARE_AI_GATEWAY_TOKEN or OPENROUTER_API_KEY in .env.local and restart Vite.",
  openrouter:
    "OpenRouter request failed. Check the model, API key and Cloudflare AI Gateway settings.",
  origin: "Request blocked. Open the local Vite URL directly.",
  missing: "Codex CLI not found on the Vite server PATH.",
  permission: "The Vite server cannot execute Codex.",
  auth: "Codex authentication failed. Run codex login.",
  limit: "Codex usage limit reached. Try again later.",
  timeout: "Codex timed out after 60 seconds. Try again.",
  network: "Codex could not reach OpenAI. Check your connection.",
  invalid: "Codex returned invalid JSON. Try again.",
  cli: "Codex exited with an error. Check the Vite terminal.",
  cloudflare: "Workers AI request failed",
  config:
    "Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in .env.local and restart Vite.",
} as const;

// Only explicitly user-facing reasons may cross the diagnostics boundary.
// This also covers an older server returning a provider-specific reason.
export function aiErrorMessage(
  reason: unknown,
  status: number,
  retryAfter: string | null,
  t: (key: string, params?: Record<string, string>) => string,
  diagnostics?: typeof settingsAiErrors,
) {
  const messages = diagnostics ?? publicErrors;
  const code = reason === "service" && diagnostics ? "openrouter" : reason;
  const key =
    typeof code === "string" && Object.hasOwn(messages, code)
      ? messages[code as keyof typeof messages]
      : publicErrors.service;
  const message = t(key, {
    seconds: retryAfter && /^\d+$/.test(retryAfter) ? retryAfter : "?",
  });
  return diagnostics ? `${message} (HTTP ${status})` : message;
}

export function codexFailure(
  error: { code?: number | string; killed?: boolean },
  stderr: string,
): keyof typeof settingsAiErrors {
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
