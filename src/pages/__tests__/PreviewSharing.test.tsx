/**
 * @jest-environment-options {"url":"https://abcd1234-dya-studio-pr.cormoran707.workers.dev/release-notes?private=true#token"}
 */
import { render, screen } from "@testing-library/react";
import { getLatestRelease } from "../../i18n/releaseNotes";
import { HomePage } from "../HomePage";
import { ReleaseNotesPage } from "../ReleaseNotesPage";

test("both pages share this preview without leaking the query or hash", () => {
  const home = render(<HomePage />);
  const url = (name: RegExp) =>
    new URL(
      (screen.getByRole("link", { name }) as HTMLAnchorElement).href,
    ).searchParams.get("url");
  const expected =
    window.location.origin +
    "/release-notes/" +
    getLatestRelease()!.version +
    "/en/";
  expect(url(/^Share on X$/)).toBe(window.location.origin);
  expect(url(/Share on X —/)).toBe(expected);
  home.unmount();
  render(<ReleaseNotesPage onBack={() => {}} />);
  expect(url(/Share on X —/)).toBe(expected);
});
