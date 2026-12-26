import { IconBrandX } from "@tabler/icons-react";
import { useLanguage } from "../hooks/useLanguage";
import { shareOnX } from "../lib/releaseShare";
import type { Release } from "../i18n/releaseNotes";

export function ReleaseShareLink({ release }: { release: Release }) {
  const { language, t } = useLanguage();
  return (
    <a
      aria-label={`${t("Share on X")} — DYA Studio ${release.version}`}
      href={shareOnX(release, language, window.location.origin)}
      target="_blank"
      rel="noopener noreferrer"
      className="btn-ghost ml-auto inline-flex items-center gap-2 ring-1 ring-inset ring-[var(--color-border)] text-sm"
    >
      <IconBrandX size={16} aria-hidden="true" />
      {t("Share on X")}
    </a>
  );
}
