import {
  CHANGE_CATEGORIES,
  getReleases,
  localizeText,
  type Release,
} from "../i18n/releaseNotes";
import { languages, type Language } from "../i18n/languages";

export const SITE_URL = "https://studio.dya.cormoran.works";

export function sharedRelease(pathname: string) {
  const match = /^\/release-notes\/([0-9.]+)\/([a-z]+)\/$/.exec(pathname);
  if (!match) return null;
  const language = languages.find((l) => l === match[2]);
  const release = getReleases().find((r) => r.version === match[1]);
  return release && language ? { release, language } : null;
}

export function releaseCard(release: Release, language: Language) {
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
  const canonical = SITE_URL + path;
  return {
    path,
    label,
    title,
    description,
    canonical,
    image: canonical + "card.jpg",
  };
}

export function shareOnX(release: Release, language: Language) {
  const { title, canonical } = releaseCard(release, language);
  return (
    "https://twitter.com/intent/tweet?" +
    new URLSearchParams({
      text: title,
      url: canonical,
      lang: language === "zh" ? "zh-cn" : language,
    })
  );
}
