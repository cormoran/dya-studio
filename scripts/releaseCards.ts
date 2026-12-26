import { readFileSync } from "node:fs";
import {
  createCanvas,
  GlobalFonts,
  loadImage,
  type Image,
} from "@napi-rs/canvas";
import {
  CHANGE_CATEGORIES,
  getReleases,
  isUpcoming,
  localizeText,
  type Release,
} from "../src/i18n/releaseNotes";
import { devOrigin } from "../src/lib/settingsAiSiteKey";
import { releaseCard, SITE_URL } from "../src/lib/releaseShare";
import { languages, type Language } from "../src/i18n/languages";
import type { Plugin } from "vite";

type Card = ReturnType<typeof releaseCard>;

// Prefer curated highlights, then cover different categories before repeating one.
export function cardHighlights(release: Release, language: Language) {
  const groups = CHANGE_CATEGORIES.map((c) => release.changes[c] ?? []);
  const candidates = [
    ...(release.summary?.highlights ?? []),
    ...groups.map((group) => group[0]),
    ...groups.flatMap((group) => group.slice(1)),
  ];
  const texts = new Set<string>();
  for (const item of candidates) {
    if (item) texts.add(localizeText(item, language));
    if (texts.size === 3) break;
  }
  if (!texts.size && release.summary?.lead)
    texts.add(localizeText(release.summary.lead, language));
  return [...texts];
}

function draw(card: Card, language: Language, logo: Image, release: Release) {
  const canvas = createCanvas(1200, 600);
  const ctx = canvas.getContext("2d");
  const bg = ctx.createLinearGradient(0, 600, 1200, 0);
  bg.addColorStop(0, "#090e20");
  bg.addColorStop(0.6, "#142345");
  bg.addColorStop(1, "#154961");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 1200, 600);
  ctx.save();
  ctx.translate(914, -65);
  ctx.scale(0.65, 0.65);
  ctx.rotate(0.22);
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 5; col++) {
      const x = col * 106 + row * 24,
        y = row * 104;
      ctx.beginPath();
      ctx.roundRect(x, y + 7, 94, 91, 17);
      ctx.fillStyle = "#07172d";
      ctx.fill();
      ctx.beginPath();
      ctx.roundRect(x, y, 94, 91, 17);
      ctx.fillStyle = row === 1 && col === 1 ? "#4de5d0" : "#234563";
      ctx.fill();
      ctx.strokeStyle = "#ffffff38";
      ctx.lineWidth = 2;
      ctx.stroke();
      if (row === 1 && col === 1) ctx.drawImage(logo, x + 14, y + 5, 66, 66);
    }
  }
  ctx.restore();
  const font = language === "zh" ? "SC" : "JP";
  ctx.fillStyle = "#fff";
  ctx.font = `bold 48px ${font}`;
  ctx.fillText("DYA Studio", 62, 83);
  ctx.fillStyle = "#65f7dc";
  ctx.font = `bold 34px ${font}`;
  ctx.fillText(card.label, 355, 81);
  ctx.fillStyle = "#a3caff";
  ctx.font = `bold 44px ${font}`;
  ctx.fillText(release.version, 63, 151);
  const count = CHANGE_CATEGORIES.reduce(
    (sum, c) => sum + (release.changes[c]?.length ?? 0),
    0,
  );
  if (count) {
    const afterVersion = ctx.measureText(release.version).width + 95;
    ctx.font = `bold 27px ${font}`;
    ctx.fillText(
      {
        en: `${count} ${count === 1 ? "change" : "changes"}`,
        ja: `${count} 件の変更`,
        zh: `${count} 项更新`,
      }[language],
      afterVersion,
      149,
    );
  }
  ctx.fillStyle = "#ffffff38";
  ctx.fillRect(64, 198, 1072, 2);
  const highlights = cardHighlights(release, language);
  if (!highlights.length)
    highlights.push(
      {
        en: "No changes recorded for this release.",
        ja: "このリリースに記録された変更はありません。",
        zh: "此版本没有记录更改。",
      }[language],
    );
  const segmenter = new Intl.Segmenter(language, { granularity: "word" });
  const limit = highlights.length === 1 ? 5 : highlights.length === 2 ? 3 : 2;
  const wrap = (text: string) => {
    const lines = [""];
    for (const { segment } of segmenter.segment(text)) {
      const i = lines.length - 1;
      // Keep closing punctuation on the preceding line. fillText fits the extra glyph.
      if (
        lines[i] &&
        !/^[。、，！？：；）」』】.,!?:;)]/u.test(segment) &&
        ctx.measureText(lines[i] + segment).width > 1030
      )
        lines.push(segment.trimStart());
      else lines[i] += segment;
      if (lines.length > limit) break;
    }
    return lines;
  };
  let size = highlights.length === 3 ? 31 : 36;
  let rows;
  do {
    ctx.font = `bold ${size}px ${font}`;
    rows = highlights.map(wrap);
    if (rows.every((lines) => lines.length <= limit)) break;
    size--;
  } while (size >= 26);
  let y = 260;
  for (const lines of rows) {
    ctx.fillStyle = "#65f7dc";
    ctx.beginPath();
    ctx.arc(73, y - 11, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#f4f7ff";
    if (lines.length > limit) {
      let last = lines[limit - 1].trimEnd();
      while (ctx.measureText(last + "…").width > 1030) last = last.slice(0, -1);
      lines[limit - 1] = last + "…";
    }
    for (const line of lines.slice(0, limit)) {
      ctx.fillText(line, 105, y, 1030);
      y += 46;
    }
    y += 26;
  }
  return canvas.toBuffer("image/jpeg", 92);
}

export function cardHtml(html: string, card: Card, language: Language) {
  const escape = (value: string) =>
    value
      .replaceAll("&", "&amp;")
      .replaceAll('"', "&quot;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;");
  const title = escape(card.title),
    description = escape(card.description);
  return html
    .replace('<html lang="en">', `<html lang="${language}">`)
    .replace(
      /<meta\s+(?:property="og:(?:title|description|url|image)"|name="description")[^>]*>/g,
      "",
    )
    .replace(
      /<title>.*?<\/title>/,
      () => `<title>${title}</title>
    <link rel="canonical" href="${card.canonical}" />
    <meta name="description" content="${description}" />
    <meta property="og:title" content="${title}" />
    <meta property="og:description" content="${description}" />
    <meta property="og:url" content="${card.canonical}" />
    <meta property="og:image" content="${card.image}" />
    <meta property="og:image:alt" content="${title}" />`,
    );
}

// Keep the built app entry and its hashed asset URLs, but serve a distinct
// initial head to crawlers that never run JavaScript.
export function releaseCards(buildLabel?: string): Plugin {
  // PR origins are assigned after upload. The preview Worker expands these paths.
  const origin =
    buildLabel === "PullRequest"
      ? ""
      : buildLabel === "Dev"
        ? devOrigin
        : SITE_URL;
  return {
    name: "release-cards",
    apply: "build",
    enforce: "post",
    async generateBundle(_, bundle) {
      const entry = bundle["index.html"];
      if (entry?.type !== "asset") throw new Error("Missing web entry");
      for (const [family, subset] of [
        ["jp", "japanese"],
        ["sc", "chinese-simplified"],
      ]) {
        for (const range of [subset, "latin"]) {
          const file = `node_modules/@fontsource/noto-sans-${family}/files/noto-sans-${family}-${range}-700-normal.woff2`;
          if (!GlobalFonts.registerFromPath(file, family.toUpperCase()))
            throw new Error(`Missing ${file}`);
        }
      }
      const logo = await loadImage(
        Buffer.from(
          readFileSync("src/assets/dya.svg", "utf8").replace(
            "var(--color-text, #ffffff)",
            "#09213a",
          ),
        ),
      );
      for (const release of getReleases()) {
        if (isUpcoming(release)) continue;
        for (const language of languages) {
          const card = releaseCard(release, language, origin);
          const dir = card.path.slice(1);
          this.emitFile({
            type: "asset",
            fileName: dir + "index.html",
            source: cardHtml(String(entry.source), card, language),
          });
          this.emitFile({
            type: "asset",
            fileName: dir + "card.jpg",
            source: draw(card, language, logo, release),
          });
        }
      }
    },
  };
}
