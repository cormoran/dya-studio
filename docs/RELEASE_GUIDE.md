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
4. On merge, `verify-publication` checks the same-repository release PR,
   merge SHA and applicable hardware gate. `stage-release` builds that commit
   and sends only `dist/` to the [release Worker](../release-worker/worker.mjs).
   The Worker creates an **undeployed** static version of `dya-studio`.
5. Open the Actions summary and test the Version URL in an isolated browser
   without a Cloudflare session, real device or production credentials.
   Treat candidate JavaScript and GitHub-supplied labels as untrusted.
   From a separate owner session, open **Workers & Pages → dya-studio →
   Deployments → Promote deployment**. Match the exact version UUID, tag,
   commit and asset digest against the reviewed candidate. Select 100% and
   confirm. Never promote by recency alone. Cloudflare's
   [deployment controls](https://developers.cloudflare.com/workers/versions-and-deployments/deployment-management/)
   also support rollback.
6. The separate `publish-release` job checks the current deployment every
   minute for about an hour. Only the matching UUID at 100% proceeds to the
   merged commit tag, GitHub Release with its `/release-notes#YYYY.MM.DD.N`
   link, desktop workflow dispatch and release branch cleanup.

For a rejected candidate, cancel the waiting job and leave production alone.
A timeout, partial rollout, API failure or different version cannot complete
the gate. After promotion use **Re-run failed jobs** on the original run to
resume with the same UUID. Re-running staging creates a new candidate.
Before merge, rerun the original preparation to reuse the temporary branch.
Resolve pending releases before preparing another since numbering uses tags.
For an abandoned merged release, reconcile the promoted notes and version
before the next dispatch. Rolling back the website does not undo tags or installers.

## Owner setup before the first gated release

GitHub can propose arbitrary web content. Keep control of production, its
domain and the release Worker outside every GitHub and agent credential.
[Uploading and deploying both require Editor](https://developers.cloudflare.com/workers/authorization/workers/).
The Worker enforces the distinction by using only the
[static upload and version creation APIs](https://developers.cloudflare.com/workers/static-assets/direct-upload/).
GitHub administrators can still independently publish GitHub releases and
desktop binaries. This boundary protects the web deployment only.

1. Use an owner-only Cloudflare session with MFA and an isolated workstation.
   Keep browser sessions and Wrangler credentials out of agent access. Pause
   releases. Revoke the old production API token at Cloudflare and remove
   `CLOUDFLARE_API_TOKEN_RELEASE` and the unused `CLOUDFLARE_ACCOUNT_ID_RELEASE`
   from the GitHub `cloudflare-release` environment. Check other repositories,
   account-wide tokens, Git integrations, automatic builds, DNS, routes and
   custom domains for alternate production write paths. Disable those paths.
2. Replace broad tokens in `preview-auto` and `approval-required`. Limit
   Workers access to `dya-studio-dev` for previews and additionally
   `dya-studio-test-dashboard` in `preview-auto`, preserving only the required
   evidence bucket access there. Neither token may edit production or the
   release Worker. Use a separate account if isolation cannot be enforced.
3. Review the [manual deployment script](../release-worker/deploy.sh),
   Worker source and Wrangler configuration in this repository. On the
   isolated owner workstation, follow the [Japanese setup guide](../release-worker/README.md).
   Run `./release-worker/deploy.sh --dry-run`, check the account with
   `wrangler whoami`, then run `./release-worker/deploy.sh --deploy` to
   create or update **dya-studio-release**. Do not enable automatic deployments.
4. In that Worker's Dashboard settings add plain variables `ACCOUNT_ID`
   (production account) and `SUBDOMAIN` (the account's workers.dev label
   without the suffix). Add two **secrets** and deploy the settings:
   - `PRODUCTION_TOKEN` — new API token scoped to Editor for the existing
     `dya-studio` Worker alone. Keep it exclusively at Cloudflare.
   - `UPLOAD_TOKEN` — independent random value, e.g. `openssl rand -hex 32`.
     It can submit candidates and read the active UUID. Rotate if leaked.
5. Enable Version URLs for `dya-studio`. Set GitHub environment
   `cloudflare-release` variable `RELEASE_URL` to
   `https://dya-studio-release.<subdomain>.workers.dev` without a trailing slash
   and secret `RELEASE_TOKEN` to the **upload** value. Preserve Vite settings.
   Restrict the environment to main. GitHub reviewers, if configured, apply
   to both jobs and are optional for this Cloudflare gate.
6. Test first in an isolated account with a disposable `dya-studio` Worker.
   Confirm unauthorized requests return 403, stage a build, check that the
   live UUID stays unchanged, verify SPA deep links on the preview, then
   promote in Dashboard and verify the live UUID changes. Check rollback.
   For local tests run `npm run build` and
   `TEST_DIST=1 node --test release-worker/worker.test.mjs` with a mocked API.

The Worker accepts up to 500 files and 12 MiB including multipart overhead.
A 400 indicates invalid metadata, size or assets. Check allowed extensions
when adding asset types. A 502 indicates a failed request or upstream error.
Check Cloudflare settings, CPU limits and token scope before retrying.
The asset digest is SHA-256 of sorted lines joined with LF, no trailing LF,
each containing the file's lowercase SHA-256 hex, two spaces and its absolute
asset path. Compare with an independent build when provenance matters.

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
