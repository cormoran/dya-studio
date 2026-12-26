import type { Plugin } from "vite";
import preview from "../src/i18n/betaNotes.json";
import {
  CHANGE_CATEGORIES,
  getCurrentVersion,
  getReleases,
  isEmptyRelease,
  isUpcoming,
  type LocalizedText,
} from "../src/i18n/releaseNotes";
import { SITE_URL } from "../src/lib/releaseShare";

export function betaNotesFeed() {
  const baseVersion = getCurrentVersion();
  const upcoming = getReleases().find(isUpcoming);
  const changes: LocalizedText[] =
    upcoming && !isEmptyRelease(upcoming)
      ? [
          upcoming.summary?.lead,
          ...(upcoming.summary?.highlights ?? []),
          ...CHANGE_CATEGORIES.flatMap((c) => upcoming.changes[c] ?? []),
        ].filter((entry): entry is LocalizedText => !!entry)
      : preview.baseVersion === baseVersion
        ? preview.changes
        : [];
  return {
    baseVersion,
    changes: changes.map(({ en, ja, zh }) => ({ en, ja, zh })),
  };
}

export function betaNotesPlugin(): Plugin {
  return {
    name: "beta-notes",
    apply: "build",
    generateBundle() {
      this.emitFile({
        type: "asset",
        fileName: "beta-notes.json",
        source: JSON.stringify(betaNotesFeed()),
      });
      this.emitFile({
        type: "asset",
        fileName: "_headers",
        source: `/beta-notes.json
  Access-Control-Allow-Origin: ${SITE_URL}
  Cache-Control: no-cache
`,
      });
    },
  };
}
