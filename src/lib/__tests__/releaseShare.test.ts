import { readFileSync } from "node:fs";
import { cardHtml, cardHighlights } from "../../../scripts/releaseCards";
import { getReleases, isUpcoming } from "../../i18n/releaseNotes";
import { languages } from "../../i18n/languages";
import { devOrigin } from "../settingsAiSiteKey";
import {
  SITE_URL,
  shareOrigin,
  releaseCard,
  sharedRelease,
} from "../releaseShare";

const template = readFileSync("index.html", "utf8");
test.each(languages)(
  "every published %s card has its own crawler-visible metadata",
  (lang) => {
    for (const release of getReleases().filter((r) => !isUpcoming(r))) {
      const card = releaseCard(release, lang);
      expect(sharedRelease(card.path)).toEqual({ release, language: lang });
      const html = new DOMParser().parseFromString(
        cardHtml(template, card, lang),
        "text/html",
      );
      expect(html.documentElement.lang).toBe(lang);
      expect(html.title).toContain(release.version);
      expect(
        html.querySelector('link[rel="canonical"]')?.getAttribute("href"),
      ).toBe(card.canonical);
      expect(
        html
          .querySelector('meta[name="twitter:card"]')
          ?.getAttribute("content"),
      ).toBe("summary_large_image");
      for (const [key, value] of Object.entries({
        url: card.canonical,
        image: card.image,
        title: card.title,
        description: card.description,
      })) {
        const tags = html.querySelectorAll(`meta[property="og:${key}"]`);
        expect(tags).toHaveLength(1);
        expect(tags[0].getAttribute("content")).toBe(value);
      }
    }
  },
);
test("escapes release text and falls back to English for missing translations", () => {
  const text = 'A & "B"><script id="unexpected"></script>';
  const card = releaseCard(
    { ...getReleases()[1], summary: { lead: { en: text, ja: "日本語" } } },
    "zh",
  );
  const doc = new DOMParser().parseFromString(
    cardHtml(template, card, "zh"),
    "text/html",
  );
  expect(doc.querySelector("#unexpected")).toBeNull();
  expect(
    doc
      .querySelector('meta[property="og:description"]')
      ?.getAttribute("content"),
  ).toBe(text);
});
test("never associates unknown links with the newest release", () => {
  expect(sharedRelease("/release-notes/upcoming/ja/")).toBeNull();
  expect(sharedRelease("/release-notes/2000.01.01.0/en/")).toBeNull();
  expect(
    sharedRelease(`/release-notes/${getReleases()[1].version}/fr/`),
  ).toBeNull();
});

test("shows up to three distinct highlights, covering categories before repeats", () => {
  const change = (en: string) => ({ en, ja: en });
  const release = {
    ...getReleases()[1],
    summary: undefined,
    changes: {
      major: [change("one"), change("two")],
      minor: [change("three")],
      patch: [change("four")],
    },
  };
  expect(cardHighlights(release, "zh")).toEqual(["one", "three", "four"]);
  expect(
    cardHighlights(
      {
        ...release,
        summary: { highlights: [change("editor pick"), change("one")] },
      },
      "en",
    ),
  ).toEqual(["editor pick", "one", "three"]);
});

test.each([
  devOrigin,
  "https://abcd1234-dya-studio-pr.cormoran707.workers.dev",
  SITE_URL,
])("keeps release URLs and images on %s", (origin) => {
  const release = getReleases().find((r) => !isUpcoming(r))!;
  const card = releaseCard(release, "ja", shareOrigin(origin));
  expect(card.canonical).toBe(origin + card.path);
  expect(card.image).toBe(origin + card.path + "card.jpg");
});
test.each([
  "null",
  "http://localhost:5173",
  "https://other.example",
  devOrigin + ".example",
])("uses production for non-deployment origin %s", (origin) => {
  expect(shareOrigin(origin)).toBe(SITE_URL);
});
