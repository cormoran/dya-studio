# Release & Release Notes Guide

DYA Studio ships from `main` via a manually triggered release, and every release
is recorded in the in-app **Release Notes** page
(`https://studio.dya.cormoran.works/release-notes`).

## Versioning

Versions are date based: `YYYY.MM.DD.N`, where `N` starts at `0` and increments
for each additional release on the same day (e.g. `2026.04.01.0`,
`2026.04.01.1`). The version is decided by the release CI at dispatch time — you
never set it by hand.

## How a release happens

First complete and merge the dedicated release-notes PR described below. Then
start the **Release DYA Studio** workflow (`.github/workflows/release.yml`)
manually (`workflow_dispatch`). It:

1. Runs `node scripts/release.ts`, which resolves the next `YYYY.MM.DD.N` from
   today's date and existing git tags, then rewrites
   `src/i18n/releaseNotes.json`: the `upcoming` section becomes that version
   (dated today) and a fresh empty `upcoming` is prepended.
2. Pushes the change to a temporary `release/run-<workflow run id>` branch
   and opens a pull request to `main`.
3. Review the promoted notes and wait for the required checks. When hardware
   verification is enabled, follow the checklist below before merging. Until
   enabled, the preparation workflow opens a draft and a maintainer marks it
   ready for review to start the normal pull request build.
4. The `pull_request: closed` event starts publication only for a merged
   same-repository release PR on `main` at the matching merge SHA. It builds
   and deploys the merged commit to Cloudflare Pages, then tags it
   `vYYYY.MM.DD.N`.
5. The workflow creates a GitHub Release whose body links to the matching
   section of the release notes page (`/release-notes#YYYY.MM.DD.N`).

The temporary branch is retained until publishing succeeds. Before the pull
request is merged, rerun the original preparation run rather than starting a
new dispatch to resume the same version and pull request. If publishing fails,
rerun its failed job from the merged pull request's workflow run.

The version-resolution and JSON-rewrite logic lives in
`src/lib/releaseVersioning.ts` and is unit-tested
(`src/lib/__tests__/releaseVersioning.test.ts`).

## Hardware verification for releases

Enable the gate with the repository variable `HARDWARE_RELEASE_ENABLED=true`
after setup and an end-to-end test of the protected workflows. The release
GitHub App opens the PR ready for review. Preparation dispatches
`hardware-test.yml` on `main` with the PR number, head SHA and release run ID.
Reusing an existing PR leaves its existing result in place. If a request never
arrived, dispatch the hardware workflow manually on its exact SHA.
Repository Actions settings must
allow GitHub Actions to submit pull request approvals. See
[hardware testing](HARDWARE_TESTING.md) for setup and result recording.

Wait for the web build, Renode E2E checks, demo verification, and a successful
hardware result with restoration. The workflow submits an approval for the
tested PR commit after the required jobs pass. A maintainer reviews and merges
the PR. Publication independently checks the approval, the latest hardware
result, CI, and the merged tree. Leave the original base and PR head unchanged.
If `main` advances before the merge, prepare and test a fresh release candidate
from the new base.

## Prepare release notes once before a release

**Do not edit `src/i18n/releaseNotes.json` in individual feature or fix PRs.**
Describe the user-visible outcome in each PR instead. This avoids conflicts
between parallel PRs that would otherwise edit the same `upcoming` section.

After the changes intended for a release have merged, run the
[release-notes skill](../.agents/skills/release-notes/SKILL.md) once for that
release candidate:

1. Establish the latest released `v<version>` tag and record the reviewed
   `origin/main` commit. Review `git log <tag>..origin/main` and the merged PR
   descriptions and diffs; exclude unmerged work.
2. Reconcile the user-visible outcomes with `upcoming`: add missing items,
   combine related changes, remove duplicates or stale entries, and check the
   translations and categories.
3. Open one dedicated release-notes PR, validate it, and merge it after review
   and passing CI. If more feature or fix PRs merge before dispatch, reconcile
   the additional range into this preparation before proceeding.
4. Dispatch **Release DYA Studio** only after those notes have merged. The
   workflow promotes the prepared notes; it does not discover or summarize
   changes for you.

### Entry format for the dedicated release-notes PR

- The `upcoming` section is the first entry in `releases`, with
  `"version": "upcoming"`. **If it is missing, create it** at the top of
  `releases`:

  ```json
  {
    "version": "upcoming",
    "date": null,
    "changes": { "major": [], "minor": [], "patch": [] }
  }
  ```

- Add each change as an object under the right category with **both English and
  Japanese** text:

  ```json
  { "en": "Short user-facing description.", "ja": "利用者向けの短い説明。" }
  ```

- Optionally reference the pull request(s) with a `pr` field — a single number
  or an array. It renders as a `#123` link to GitHub on the release notes page:

  ```json
  { "en": "Added X.", "ja": "X を追加しました。", "pr": 153 }
  { "en": "Reworked Y.", "ja": "Y を刷新しました。", "pr": [150, 128] }
  ```

- Write from the user's perspective (what changed for them), not the
  implementation. Keep each entry to one sentence.

### Optional release summary

A release can carry an optional `summary` above the categorized changes — a
`lead` sentence and a few `highlights` — for a human overview of a big release.
Both are bilingual `{ "en": ..., "ja": ... }`. Add it to the `upcoming` section
(it carries into the release), and only when it adds value:

```json
{
  "version": "upcoming",
  "date": null,
  "summary": {
    "lead": {
      "en": "A big update across the board.",
      "ja": "全体的に大規模にアップデートしました。"
    },
    "highlights": [{ "en": "Added X.", "ja": "X を追加しました。" }]
  },
  "changes": { "major": [], "minor": [], "patch": [] }
}
```

Purely internal changes (refactors, test-only changes, CI tweaks, dependency
bumps with no user-visible effect) do **not** need an entry.

## Classifying a change: major / minor / patch

Put each entry under the category that matches its primary user impact:

- **major** — a new feature, a behavior change or meaningful behavior
  improvement, or a breaking change.
- **minor** — visual refinement or a small behavior change.
- **patch** — an internal, non-visible change, a small wording improvement, or
  another similarly small correction worth communicating.

When a change spans categories, use the category that best represents the
outcome users experience rather than the implementation's size.
