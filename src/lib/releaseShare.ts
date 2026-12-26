import {
  CHANGE_CATEGORIES,
  getReleases,
  localizeText,
  type Release,
} from "../i18n/releaseNotes";
import { languages, type Language } from "../i18n/languages";

import { devOrigin, previewId } from "./settingsAiSiteKey";

export const SITE_URL = "https://studio.dya.cormoran.works";

/** Only public deployments have shareable URLs. Local and desktop builds use production. */
export function shareOrigin(origin: string) {
  return origin && (origin === devOrigin || previewId(origin))
    ? origin
    : SITE_URL;
}

export function sharedRelease(pathname: string) {
  const match = /^\/release-notes\/([0-9.]+)\/([a-z]+)\/$/.exec(pathname);
  if (!match) return null;
  const language = languages.find((l) => l === match[2]);
  const release = getReleases().find((r) => r.version === match[1]);
  return release && language ? { release, language } : null;
}

export function releaseCard(
  release: Release,
  language: Language,
  origin = SITE_URL,
) {
  const { version, summary, changes } = release;
  if (!/^\d{4}\.\d{2}\.\d{2}\.\d+$/.test(version))
    throw new Error("Invalid published version");
  const path = `/release-notes/${version}/${language}/`;
  const label = { en: "Release Notes", ja: "リリースノート", zh: "发布说明" }[
    language
  ];
  const title = `DYA Studio ${version} — ${label}`;
  const lead =
    summary?.lead ??
    summary?.highlights?.[0] ??
    CHANGE_CATEGORIES.map((c) => changes[c]?.[0]).find(Boolean);
  const description = lead ? localizeText(lead, language) : title;
  const canonical = origin + path;
  return {
    path,
    label,
    title,
    description,
    canonical,
    image: canonical + "card.jpg",
  };
}

export function shareOnX(release: Release, language: Language, origin: string) {
  const { title, canonical } = releaseCard(
    release,
    language,
    shareOrigin(origin),
  );
  return (
    "https://twitter.com/intent/tweet?" +
    new URLSearchParams({
      text: title,
      url: canonical,
      lang: language === "zh" ? "zh-cn" : language,
    })
  );
}
