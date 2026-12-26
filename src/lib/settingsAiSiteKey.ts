// Never load Turnstile or send settings from a preview, desktop or copied build.
export function settingsAiSiteKey(
  origin: string | undefined,
  buildLabel: string | null,
  devKey?: string,
  releaseKey?: string,
): string {
  if (
    buildLabel === "Dev" &&
    origin === "https://dya-studio-dev.cormoran707.workers.dev"
  )
    return devKey?.trim() ?? "";
  if (buildLabel === null && origin === "https://studio.dya.cormoran.works")
    return releaseKey?.trim() ?? "";
  return "";
}
