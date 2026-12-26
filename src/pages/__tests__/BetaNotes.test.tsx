/**
 * @jest-environment-options {"url":"https://studio.dya.cormoran.works/release-notes"}
 */
import { render, screen, act } from "@testing-library/react";
import { ReleaseNotesPage } from "../ReleaseNotesPage";
import {
  getCurrentVersion,
  getLatestRelease,
  parseBetaNotes,
} from "../../i18n/releaseNotes";
import { devOrigin } from "../../lib/settingsAiSiteKey";
import { LanguageProvider } from "../../contexts/LanguageContext";
import { betaNotesFeed } from "../../../scripts/betaNotes";

import * as notes from "../../i18n/releaseNotes";
import { emptyUpcoming } from "../../lib/releaseVersioning";

const baseVersion = getCurrentVersion();
const changes = [{ en: "Try it", ja: "試せます", zh: "试用" }];
const original = global.fetch;
const request = jest.fn();
beforeEach(() => {
  jest
    .spyOn(notes, "getReleases")
    .mockReturnValue([emptyUpcoming(), getLatestRelease()!]);
  global.fetch = request;
  request.mockReset();
});
afterEach(() => {
  jest.restoreAllMocks();
  global.fetch = original;
  localStorage.removeItem("dya-studio-language");
});
test("Dev only advertises highlights for its base release", () => {
  const feed = betaNotesFeed();
  expect(feed.baseVersion).toBe(baseVersion);
  expect(parseBetaNotes(feed)).toEqual(feed.changes.slice(0, 5));
});
test.each([
  null,
  {},
  { baseVersion, changes: [{ en: [], ja: "invalid" }] },
  { baseVersion: "2000.01.01.0", changes },
])("rejects malformed or stale data %j", (value) => {
  expect(parseBetaNotes(value)).toEqual([]);
});
test("loads localized beta changes without sending cookies or the referring URL", async () => {
  localStorage.setItem("dya-studio-language", "ja");
  request.mockResolvedValue({
    ok: true,
    headers: { get: () => "application/json" },
    json: async () => ({ baseVersion, changes }),
  });
  render(
    <LanguageProvider>
      <ReleaseNotesPage onBack={() => {}} />
    </LanguageProvider>,
  );
  expect(await screen.findByText("試せます")).toBeInTheDocument();
  expect(request).toHaveBeenCalledWith(
    devOrigin + "/beta-notes.json",
    expect.objectContaining({
      credentials: "omit",
      referrerPolicy: "no-referrer",
      redirect: "error",
    }),
  );
  expect(screen.queryByText("次回リリース予定")).toBeNull();
});
test("does not fetch on shared pages", () => {
  render(<ReleaseNotesPage selected={getLatestRelease()!} onBack={() => {}} />);
  expect(request).not.toHaveBeenCalled();
});
test("shows published history offline", async () => {
  request.mockRejectedValue(new Error("offline"));
  await act(async () => {
    render(<ReleaseNotesPage onBack={() => {}} />);
  });
  expect(screen.queryByRole("complementary")).toBeNull();
  expect(screen.getByText(getCurrentVersion()!)).toBeInTheDocument();
});

test("prefers prepared notes without also showing or fetching the beta list", () => {
  const upcoming = emptyUpcoming();
  upcoming.changes.major = changes;
  jest
    .mocked(notes.getReleases)
    .mockReturnValue([upcoming, getLatestRelease()!]);
  expect(betaNotesFeed().changes).toEqual(changes);
  render(<ReleaseNotesPage onBack={() => {}} />);
  expect(screen.getByText("Upcoming")).toBeInTheDocument();
  expect(screen.getByText("Try it")).toBeInTheDocument();
  expect(request).not.toHaveBeenCalled();
});
