import { readFileSync } from "node:fs";
import {
  createCanvas,
  GlobalFonts,
  loadImage,
  type Image,
} from "@napi-rs/canvas";
import { getReleases, isUpcoming } from "../src/i18n/releaseNotes";
import { releaseCard } from "../src/lib/releaseShare";
import { languages, type Language } from "../src/i18n/languages";
import type { Plugin } from "vite";

type Card = ReturnType<typeof releaseCard>;

function draw(card: Card, language: Language, logo: Image, version: string) {
  const canvas = createCanvas(1200, 600);
  const ctx = canvas.getContext("2d");
  const bg = ctx.createLinearGradient(0, 600, 1200, 0);
  bg.addColorStop(0, "#090e20");
  bg.addColorStop(0.6, "#142345");
  bg.addColorStop(1, "#154961");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 1200, 600);
  ctx.save();
  ctx.translate(803, -84);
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
  ctx.fillStyle = "#65f7dc";
  ctx.font = `bold 36px ${font}`;
  ctx.fillText("DYA Studio", 70, 95);
  ctx.fillStyle = "#ffffff";
  ctx.font = `bold 78px ${font}`;
  ctx.fillText(card.label, 66, 209);
  ctx.font = `bold 46px ${font}`;
  ctx.fillStyle = "#a3caff";
  ctx.fillText(version, 70, 286);
  ctx.fillStyle = "#ffffff38";
  ctx.fillRect(70, 330, 1060, 2);
  ctx.fillStyle = "#f4f7ff";
  ctx.font = `bold 35px ${font}`;
  const lines = [""];
  for (const { segment } of new Intl.Segmenter(language, {
    granularity: "word",
  }).segment(card.description)) {
    const i = lines.length - 1;
    if (ctx.measureText(lines[i] + segment).width <= 1060) lines[i] += segment;
    else lines.push(segment.trimStart());
    if (lines.length > 3) {
      lines[2] = lines[2].trimEnd();
      while (ctx.measureText(lines[2] + "…").width > 1060)
        lines[2] = lines[2].slice(0, -1);
      lines[2] += "…";
      break;
    }
  }
  lines
    .slice(0, 3)
    .forEach((line, i) => ctx.fillText(line, 70, 408 + 54 * i, 1060));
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
export function releaseCards(): Plugin {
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
          const card = releaseCard(release, language);
          const dir = card.path.slice(1);
          this.emitFile({
            type: "asset",
            fileName: dir + "index.html",
            source: cardHtml(String(entry.source), card, language),
          });
          this.emitFile({
            type: "asset",
            fileName: dir + "card.jpg",
            source: draw(card, language, logo, release.version),
          });
        }
      }
    },
  };
}
