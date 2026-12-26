import { useEffect, useState } from "react";
import {
  parseBetaNotes,
  localizeText,
  type LocalizedText,
} from "../i18n/releaseNotes";
import { useLanguage } from "../hooks/useLanguage";
import { devOrigin } from "../lib/settingsAiSiteKey";
import { SITE_URL } from "../lib/releaseShare";

export function BetaNotes() {
  const { language, t } = useLanguage();
  const [changes, setChanges] = useState<LocalizedText[]>([]);
  useEffect(() => {
    // No requests from Electron, local builds or PR previews.
    if (![SITE_URL, devOrigin].includes(window.location.origin)) return;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 5000);
    async function load() {
      try {
        const response = await fetch(devOrigin + "/beta-notes.json", {
          credentials: "omit",
          redirect: "error",
          referrerPolicy: "no-referrer",
          signal: controller.signal,
        });
        if (
          !response.ok ||
          !response.headers.get("content-type")?.startsWith("application/json")
        )
          return;
        const notes = parseBetaNotes(await response.json());
        if (!controller.signal.aborted) setChanges(notes);
      } catch {
        // The bundled release history stays available offline.
      } finally {
        window.clearTimeout(timeout);
      }
    }
    void load();
    return () => {
      controller.abort();
      window.clearTimeout(timeout);
    };
  }, []);
  if (!changes.length) return null;
  return (
    <aside className="glass-card p-5 mb-6">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <h2 className="text-lg font-medium text-[var(--color-text)]">
          {t("Changes to try in beta")}
        </h2>
        <a
          className="text-sm text-[var(--color-electric)] hover:underline"
          href={devOrigin}
          target="_blank"
          rel="noopener noreferrer"
        >
          {t("Try the Beta version")} ↗
        </a>
      </div>
      <ul className="list-disc pl-5 space-y-1.5 text-sm leading-relaxed text-[var(--color-text-secondary)]">
        {changes.map((change, i) => (
          <li key={i}>{localizeText(change, language)}</li>
        ))}
      </ul>
    </aside>
  );
}
