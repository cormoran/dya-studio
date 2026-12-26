import { LanguageProvider } from "../../contexts/LanguageContext";
import { sharedRelease, SITE_URL } from "../../lib/releaseShare";
import { render, screen } from "@testing-library/react";
import {
  getLatestRelease,
  getReleases,
  isUpcoming,
  isEmptyRelease,
} from "../../i18n/releaseNotes";
import { ReleaseNotesPage } from "../ReleaseNotesPage";

describe("ReleaseNotesPage hash deep links", () => {
  const scrollIntoView = jest.fn();
  const initialUrl = window.location.href;
  const originalScrollIntoView = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    "scrollIntoView",
  );

  beforeEach(() => {
    window.history.replaceState(null, "", "/release-notes");
    scrollIntoView.mockClear();
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      value: scrollIntoView,
    });
  });

  afterEach(() => {
    window.history.replaceState(null, "", initialUrl);
    if (originalScrollIntoView) {
      Object.defineProperty(
        HTMLElement.prototype,
        "scrollIntoView",
        originalScrollIntoView,
      );
    } else {
      delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
    }
  });

  it.each(["%ZZ", "%C3%28"])(
    "keeps the release list rendered for malformed hash %s",
    (hash) => {
      window.history.replaceState(null, "", `/release-notes#${hash}`);

      render(<ReleaseNotesPage onBack={() => {}} />);

      expect(
        screen.getByRole("heading", { name: "Release Notes" }),
      ).toBeInTheDocument();
      expect(document.querySelectorAll("section[id]").length).toBe(
        getReleases().filter((r) => !isUpcoming(r) || !isEmptyRelease(r))
          .length,
      );
      expect(scrollIntoView).not.toHaveBeenCalled();
    },
  );

  it("ignores a valid hash with no matching release", () => {
    window.history.replaceState(null, "", "/release-notes#missing-release");

    render(<ReleaseNotesPage onBack={() => {}} />);

    expect(
      screen.getByRole("heading", { name: "Release Notes" }),
    ).toBeInTheDocument();
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it.each([
    { label: "ordinary", encoded: false },
    { label: "encoded", encoded: true },
  ])("scrolls to an existing release with an $label hash", ({ encoded }) => {
    const version = getReleases().find(
      (release) => release.version !== "upcoming",
    )!.version;
    const hash = encoded ? version.replaceAll(".", "%2E") : version;
    window.history.replaceState(null, "", `/release-notes#${hash}`);

    render(<ReleaseNotesPage onBack={() => {}} />);

    const target = document.getElementById(version);
    expect(target).not.toBeNull();
    expect(scrollIntoView).toHaveBeenCalledWith({ block: "start" });
    expect(scrollIntoView.mock.contexts[0]).toBe(target);
  });
});

describe("release sharing", () => {
  afterEach(() => {
    localStorage.removeItem("dya-studio-language");
    window.history.replaceState(null, "", "/");
  });
  it.each([
    ["ja", "X で共有", "リリースノート"],
    ["zh", "分享到 X", "发布说明"],
    ["en", "Share on X", "Release Notes"],
  ])("shares only the latest published release in %s", (lang, label, title) => {
    const latest = getLatestRelease()!;
    localStorage.setItem("dya-studio-language", lang);
    window.history.replaceState(null, "", "/release-notes?code=private");
    render(
      <LanguageProvider>
        <ReleaseNotesPage onBack={() => {}} />
      </LanguageProvider>,
    );
    const link = screen.getByRole("link", {
      name: new RegExp(label),
    }) as HTMLAnchorElement;
    expect(link.closest("section")?.id).toBe(latest.version);
    const intent = new URL(link.href);
    expect(intent.origin + intent.pathname).toBe(
      "https://twitter.com/intent/tweet",
    );
    expect(intent.searchParams.get("url")).toBe(
      `${SITE_URL}/release-notes/${latest.version}/${lang}/`,
    );
    expect(intent.searchParams.get("text")).toContain(title);
    expect(link.target).toBe("_blank");
  });
  it("opens an older release in the linked language without changing preferences", () => {
    const previous = getReleases().filter((r) => r.date)[1];
    localStorage.setItem("dya-studio-language", "en");
    window.history.replaceState(
      null,
      "",
      `/release-notes/${previous.version}/ja/`,
    );
    const selected = sharedRelease(window.location.pathname)!.release;
    render(
      <LanguageProvider>
        <ReleaseNotesPage selected={selected} onBack={() => {}} />
      </LanguageProvider>,
    );
    expect(
      screen.getByRole("heading", { name: "リリースノート" }),
    ).toBeInTheDocument();
    expect(screen.getByText(previous.version)).toBeInTheDocument();
    expect(screen.queryByText(getLatestRelease()!.version)).toBeNull();
    expect(screen.queryByText("X で共有")).toBeNull();
    expect(localStorage.getItem("dya-studio-language")).toBe("en");
  });
});
