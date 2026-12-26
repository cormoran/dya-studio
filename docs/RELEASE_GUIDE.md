# Release & Release Notes Guide

DYA Studio ships from `main` via a manually triggered release, and every release
is recorded in the in-app **Release Notes** page
(`https://studio.dya.cormoran.works/release-notes`).

## Versioning

Versions are date based: `YYYY.MM.DD.N`, where `N` starts at `0` and increments
for each additional release on the same day (e.g. `2026.04.01.0`,
`2026.04.01.1`). The version is decided by the release CI at dispatch time — you
never set it by hand.

## Optional AI support

Follow the [production AI setup guide](SETTINGS_AI_RELEASE.md) for the
reviewed release revision. The owner deploys the two API routes separately.
Set the public `SETTINGS_AI_RELEASE_SITE_KEY` variable in the
`cloudflare-release` environment before staging to enable AI on the live
site. An empty variable leaves AI disabled. The review URL does not run AI.

## How a release happens

First complete and merge the dedicated release-notes PR described below. Then
start the **Release DYA Studio** workflow (`.github/workflows/release.yml`)
manually (`workflow_dispatch`). Only the repository owner can start or
rerun preparation, including when hardware verification is disabled. It:

1. Runs `node scripts/release.ts`, which resolves the next `YYYY.MM.DD.N` from
   today's date and existing git tags, then rewrites
   `src/i18n/releaseNotes.json`: the `upcoming` section becomes that version
   (dated today) and a fresh empty `upcoming` is prepended.
2. Pushes the change to a temporary `release/run-<workflow run id>` branch
   and opens a pull request to `main`. The release source is the main SHA at
   dispatch plus this single notes promotion. Other PRs can merge into main
   while checks run. They belong to the next release. Do not update, rebase
   or add commits to the release branch. If it conflicts, close the PR and
   start again after reconciling the notes.
3. Review the promoted notes and wait for the required checks. The web build,
   demo and Renode jobs check out the release PR head. The dispatch commit
   must remain on the first-parent history of main through publication.
   When hardware verification is enabled, follow the checklist below. Until
   enabled, the preparation workflow opens a draft and a maintainer marks it
   ready for review to start the normal pull request build.
4. On merge, `verify-publication` checks the same-repository release PR,
   original dispatch, notes-only commit and applicable hardware gate.
   `stage-release` builds the release PR head, excluding later main changes.
   It sends static assets, Japanese notes, PR number, version and commit
   to the independently managed
   Cloudflare release service. It returns an undeployed version and a review
   link. Actions posts the link on the release PR and exits. If the comment
   fails, use the stage summary. The link does not grant access.
5. The owner opens the expected review origin with Cloudflare Access and
   a passkey. Check the version ID, commit, asset digest and changes against
   the reviewed build. Treat GitHub-supplied notes and preview content as
   untrusted. Open previews in an isolated browser without credentials or
   real devices. Select **却下** to reject or tick the confirmation box and
   choose **本番に公開する** to publish that version to all traffic.
6. Cloudflare Workflows waits up to 72 hours. After owner approval and
   confirmation of 100% traffic it dispatches [Finalize approved DYA Studio
   release](../.github/workflows/release-finalize.yml) on main with the
   candidate UUID. This job independently queries the service for the
   approved live version and matches the merged release PR before tagging
   the same PR head used for the web build. It creates the GitHub Release,
   dispatches desktop builds from that tag and cleans up the release branch.

Before merge, rerun the original preparation to reuse the temporary branch.
Resolve one release at a time because numbering uses tags. Cancelling Actions
after staging does **not** revoke the candidate. Reject it on the review page.
After rejection or expiry, rerun staging for a new candidate or reconcile
the promoted notes before starting a different release. For an uncertain
deployment, check the actual production version before retrying. If only the
GitHub callback failed, dispatch the finalization workflow manually with the
same live UUID. A different or partially deployed UUID fails verification.
Rolling back the site does not retract tags or desktop binaries.

## Owner setup before the first gated release

The Cloudflare Worker, approval UI, Access policies, Workflow and deployment
instructions live in a separate private repository. Only the owner deploys
that service. Keep production credentials and Access sessions out of GitHub
and AI-controlled workstations. GitHub administrators can still distribute
desktop binaries independently.

1. Revoke legacy production tokens at Cloudflare. Remove obsolete release
   credentials from GitHub. Ensure `development` and `external-preview`
   have only their required dev, dashboard and evidence permissions. Check
   all account-wide permissions, service bindings, DNS, routes, automatic
   builds and other repositories for alternate write paths. Isolate production
   in a separate account if needed.
2. Configure the service for `dya-studio`, `cormoran/dya-studio`, branch
   `main` and `release-finalize.yml`. Protect its review origin with an
   owner-only [Access passkey policy](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/passkeys/).
   Enable Version URLs and test first with an isolated disposable target.
3. Set GitHub environment `cloudflare-release` variable `RELEASE_URL` to
   the upload service HTTPS origin without a trailing slash, and secret
   `RELEASE_TOKEN` to its upload-only credential. Preserve Vite settings.
   Cloudflare handles the owner's production approval. Leave GitHub required
   reviewers off for `cloudflare-release` so staging and the post-approval
   callback can run unattended. Keep the GitHub App key in `release-app`.
   External PR previews still require GitHub review in `external-preview`
   as described in the [preview guide](PREVIEW_DEPLOYMENT.md).
   Restrict the environment to main. Remove redundant GitHub reviewer gates
   only after production access has been isolated.
4. Verify rejected and expired candidates leave the site unchanged. Confirm
   an approved UUID triggers finalization only while live. Check rollback.
   Test the integration locally with `node --test scripts/release-candidate.test.mjs`.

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

When coordinating a private test, follow the
[release result handoff](HARDWARE_TESTING.md#release-result-handoff).
Keep the owner coordinator responsible through GitHub readback. Before
the trial, identify the private reply route, exact request and expiry.
After testing, review the evidence, record the authorized result, return
the receipt and check approval separately. A private attachment alone
leaves the PR pending. If a handoff or approval is blocked, surface it
before the eight-hour deadline.

Wait for the web build, Renode E2E checks, demo verification, and a successful
hardware result with restoration. The workflow submits an approval for the
tested PR commit after the required jobs pass. A maintainer reviews and merges
the PR. Publication independently checks the approval, the latest hardware
result and CI for that exact head. Later main changes do not invalidate
the result because the merge commit is never built for publication.

## Highlight changes available in beta

For a feature people can try on Dev, add a short English, Japanese and Simplified
Chinese entry to [betaNotes.json](../src/i18n/betaNotes.json). Set `baseVersion`
to the latest published version. When that version changes, replace the old
entries. Keep the most useful five first. These highlights are optional and do
not replace release preparation.

The Dev build publishes `/beta-notes.json` with text only. Prepared `upcoming`
notes take precedence. The release site only shows highlights matching its own
version. Shared URLs never load this feed.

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
