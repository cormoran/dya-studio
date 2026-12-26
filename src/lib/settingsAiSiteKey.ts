export const devOrigin = "https://dya-studio-dev.cormoran707.workers.dev";
export function previewId(origin?: string) {
  return /^https:\/\/([a-f0-9]{8})-dya-studio-pr\.cormoran707\.workers\.dev$/.exec(
    origin ?? "",
  )?.[1];
}

export function settingsAiSiteKey(
  origin: string | undefined,
  buildLabel: string | null,
  devKey?: string,
  releaseKey?: string,
): string {
  if (
    (buildLabel === "Dev" && origin === devOrigin) ||
    (buildLabel === "PullRequest" && previewId(origin))
  )
    return devKey?.trim() ?? "";
  if (buildLabel === null && origin === "https://studio.dya.cormoran.works")
    return releaseKey?.trim() ?? "";
  return "";
}
