# Private PR review service and VM validation

This is a **disabled draft** for `cormoran/dya-studio`. It installs no App, webhook, service, model reviewer, VM worker, ruleset, or hardware action. Review decisions and VM checks remain separate from the disabled approval writer. No external PR code, provider request, or hardware check was run while developing this change.

## Trust boundaries

`scripts/pr-review/service.py serve` accepts only signed `pull_request` events with the fixed actions `opened`, `reopened`, `synchronize`, `ready_for_review`, and `edited`. GitHub SHA-256 HMAC is checked before JSON parsing. Requests over 128 KiB, wrong repository or numeric repository/installation ID, malformed SHAs, and other actions fail closed. The private SQLite WAL uses `synchronous=FULL`, idempotent delivery IDs, transactional claims, and fixed-code audit records. A crashed `processing` row requires operator inspection; it is not silently retried. Raw webhook text never enters Orca.

The worker uses a read-scoped GitHub App installation token to acquire fixed head, base, merge base, complete file pages, immutable compare patches, and current PR/main state. The policy comes from the exact trusted main commit in local `origin/main`. Hardware paths produce a six-SHA-field `hardware-maintainer` receipt for manual `zmk-dev` work; no external PR runs there. Mixed, unclassified, workflow, dependency, renamed, binary, incomplete, or over-limit changes defer or remain static review. Software paths may become a **validation candidate** without a model result because executing fixed checks in a sealed VM grants no approval. Such candidates carry `review_status: manual_required`; a model has no authority to promote them to approval.

### Reviewer identity

The default `reviewer_backend: disabled` requires **no OpenAI Platform API key** and makes no paid model call. The host currently reports `codex login status` as “Logged in using ChatGPT”. Official [Codex noninteractive guidance](https://learn.chatgpt.com/docs/non-interactive-mode) and [Codex CLI reference](https://learn.chatgpt.com/docs/developer-commands) describe `codex exec` with an existing sign-in, while [Codex access tokens](https://learn.chatgpt.com/docs/enterprise/access-tokens) for unattended jobs are documented for Business and Enterprise workspaces. The CLI's read-only sandbox still permits read-capable agent tools; here we could not prove a boundary that hides ChatGPT authentication and host paths from those tools without exporting or mounting session credentials. Unattended subscription review therefore stays disabled. An operator can use their own signed-in Codex manually under their normal authority; no PR data is forwarded to a privileged Orca session by this service.

A separately billed `platform_api` backend remains **optional** and requires both `allow_external_review: true` and a private API key in a separate config. It uses the fixed official Responses endpoint, no tools, no environment proxy, `store: false`, a pinned model snapshot, and strict fixed output fields. It has not been invoked here and is not a production prerequisite. If the owner does not authorize outbound PR content, leave this backend disabled. Even a low-uncertainty model result cannot approve.

## Operator-owned VM stage

`scripts/pr-review/vm_runner.py` is a separate **operator-run CLI**. It has no App key, provider key, PR workflow interpreter, or model-generated command slot. Its two commands are fixed in the reviewed harness code:

- `vm-typecheck`: Node 24 runs the pinned trusted TypeScript binary with `-b`.
- `vm-unit`: Node 24 runs the pinned trusted Jest binary with `--runInBand --ci --silent`.

The operator selects an exact local Ubuntu 24.04 VM image fingerprint and a private dependency bundle built from one exact trusted main `package-lock.json`. The manifest pins the main SHA, lock SHA-256, image fingerprint, bundle SHA-256, and harness source SHA-256. The runner rejects a head with a different lockfile and verifies local Git objects and merge base before creating a capped 32 MiB archive from every regular blob in the immutable head tree. PR-controlled `.gitattributes` cannot omit files. It rejects symlinks, links, special files, traversal, and project files that could overwrite the trusted Node runtime or dependencies. The mirror must be operator-owned and updated through the trusted GitHub read transport; do not point it at a PR checkout or execute `npm ci` on a PR.

The runner creates a random disposable LXD VM with a temporary **root-disk-only** profile, one CPU, 2 GiB memory, 256 processes, and an 8 GiB disk. It checks the host LXD API's expanded devices and limits before use. There is no NIC, extra disk/mount, Docker or LXD socket, forwarded credential, USB/BLE device, or environment secret in the guest. The trusted bundle and bounded source tar enter only through LXD file push, then fixed commands run under `env -i`. Each preset has a 600-second timeout; setup and cleanup operations have their own bounds. Guest output is capped at 64 KiB and reduced to a digest and byte count in the receipt. The host runner, not a guest-reported JSON object, records child exit codes, elapsed seconds, archive/bundle/image/harness identities, and the isolation checks. Failed or incomplete presets cannot validate.

A cleanup failure fails the run. After abnormal host death, inspect and remove any `dya-val-*` VM/profile before retrying; the random run ID is in the private receipt or LXD listing. Keep the operator's LXD access and manifest outside the webhook/ingress user. Do not give the reviewer, guest, or App transport the LXD socket.

### Handoff and acceptance

When `validation_enabled: true`, the service checks the pinned manifest and emits only a typed `validation-candidate` dispatch with repo/PR and policy/head/base/merge-base SHAs plus fixed preset IDs. It never starts the VM. The operator supplies that exact identity to `vm_runner.py run` and writes its receipt to the configured private runner receipt directory. `service.py accept-validation` requires a matching prior candidate audit record, exact receipt/harness/image/bundle fields and successful child exits, then re-fetches current main and PR snapshot before recording a durable, idempotent `vm_validated_review_pending` result. The acceptance step is still review-only. A receipt file's provenance depends on the private operator-owned directory and process boundary; it is not remote attestation. The current `0600` receipt handoff assumes one trusted operator identity for runner and acceptance. A separately deployed unattended service needs a reviewed cross-user handoff with provenance and read-only access before activation; do not loosen the directory mode to make it work. The disabled approval writer independently requires verified receipt provenance, a pinned CI check identity, fresh main/head/base, low-risk policy, and stale-approval branch protection before any explicit `commit_id` review.

If the manifest, mirror object, lockfile, VM, receipt, or fresh PR/main read is missing or unverifiable, the route remains review-only or defers. No automatic VM dispatch, comment, review, or merge is deployed.

## Trusted bundle preparation

For the tested baseline, main was **`50874803b2b391d303dae0f9dbafd4d197205f14`**. Its `package-lock.json` SHA-256 was `0a24a858f18f68889952d632826e33a7731ed0c6fc680c2433ca7197bdce68cb`. In a networked disposable **trusted** Ubuntu 24.04 LXC, we extracted `git archive` of only that commit, installed Node `v24.24.0`, and ran `npm ci` with that lockfile. `--ignore-scripts` is insufficient: two pinned Git dependencies need their normal trusted build scripts. TypeScript `tsc -b` passed and Jest passed 138 suites / 1,214 tests in the builder. We made a tar of that exact `node_modules` tree plus the Node executable and transferred it by LXD control plane, verifying bundle SHA-256 `80631464bc18edccdd27a7ec1f27a079ee7d70d5b842e981071799f404a3003b`. No cache or dependencies came from a PR.

The trusted builder procedure is intentionally separate from the VM runner. With a fresh directory and the exact reviewed main SHA, the operator can run:

```sh
TRUSTED_MAIN_SHA=50874803b2b391d303dae0f9dbafd4d197205f14
mkdir -p /trusted/main
git archive "$TRUSTED_MAIN_SHA" | tar -x -C /trusted/main
cd /trusted/main
node --version  # require the operator-pinned Node 24 build
npm ci --no-audit --no-fund
node node_modules/typescript/bin/tsc -b
node node_modules/jest/bin/jest.js --runInBand --ci --silent
tar -C /trusted/main -cf /private/dya-bundle.tar node_modules -C /usr/local/bin node
sha256sum /private/dya-bundle.tar
```

Use only a trusted Git object store for `git archive`; do not clone or check out an external PR into this builder. The source archive and lockfile hash must match the selected main commit, and the Node binary path above must match the installed pinned runtime. Transfer the tar through the trusted LXD control plane and verify its digest again before creating the manifest.

For a new trusted main, repeat the build from that main SHA and lockfile in a separate networked trusted environment, then update the private manifest after verifying the new bundle and image. The VM itself must remain NIC-less and must not run `npm ci`. Do not reuse a bundle when the candidate lockfile differs. The example builder artifacts in `/tmp` are local test artifacts, not installed production state.

## Private configuration and commands

Create a `0600` configuration outside the checkout. Placeholder IDs and SHAs below are **not** deployable:

```json
{
  "schema": 1,
  "enabled": false,
  "repository": "cormoran/dya-studio",
  "repository_id": 1,
  "installation_id": 1,
  "app_id": 1,
  "webhook_secret_file": "/private/webhook-secret",
  "app_key_file": "/private/app-key.pem",
  "state_dir": "/private/state",
  "pinned_main_sha": "0000000000000000000000000000000000000000",
  "reviewer_backend": "disabled",
  "allow_external_review": false,
  "validation_enabled": false,
  "validation_manifest_file": "",
  "runner_receipt_dir": "",
  "approval_enabled": false
}
```

The separate `0600` VM manifest has only `schema`, `main_sha`, `image_fingerprint`, `bundle_path`, `bundle_sha256`, `lock_sha256`, and `harness_sha256`. The identity file has only `repository`, `pr`, `policy_sha`, `head_sha`, `base_sha`, and `merge_base_sha`. The manifest and bundle must live outside the PR checkout. For optional Platform use, add `openai_key_file` and `model: "gpt-5.2-2025-12-11"`, set `reviewer_backend: "platform_api"` and `allow_external_review: true`, and install `requirements-platform.txt` separately.

```sh
python3 -m pip install -r scripts/pr-review/requirements.txt
python3 scripts/pr-review/service.py serve --config /private/service.json
python3 scripts/pr-review/service.py work-once --config /private/service.json
python3 scripts/pr-review/vm_runner.py run --manifest /private/vm-manifest.json --identity /private/identity.json --repo /private/trusted-mirror --output /private/runner-receipts/<run>.json
python3 scripts/pr-review/service.py accept-validation --config /private/service.json --receipt /private/runner-receipts/<run>.json
```

The worker runs from a trusted checkout with `origin/main` available. For a real unattended deployment, separate OS users and credentials for ingress, GitHub read transport, LXD runner, and disabled writer, and implement the protected receipt handoff described above. Keep runner receipts and audit storage private and backed up. A bad delivery is handled by disabling ingress/service, inspecting the bounded audit by delivery ID, and rotating/revoking the App and webhook credentials if needed. No repository rules or services are modified by this PR.

Current `main` has no `.github/pr-review.yml`; promotion of a reviewed policy to main and local pin update are prerequisites to live service work. App creation/installation and webhook activation, a trusted mirror fetch path using an App token rather than the owner's `gh` credential, operator VM manifest and bundle, a separate ChatGPT reviewer boundary or manual process, a pinned required CI check identity, and stale-approval protection all require owner review and authorization. Keep the service disabled until then.

## Verification and limits

In a disposable LXC, Python regression tests cover webhook replay/signatures/allowlists, moving commits, model vetoes, disabled default without API key, candidate dispatch, receipt schema, checks identity, output/time guards, unsafe archives, hardware routing, and fail-closed publishing. A disposable KVM/LXD VM probe checked host-expanded root-only devices and limits, loopback-only guest network, output-cap rejection, and cleanup. The final-harness VM run `f445a17d932f5944798cfd15` then ran `tsc -b` and Jest on **trusted main `fb79956a000dc33ba91651468fbd50ed5b41f3d5` only**. Host-recorded exit codes were both 0 (34 and 182 seconds), the receipt matched harness SHA-256 `1a02e80321de752b0a45320c4229eae2ace0678208dc098f7da80acdc87996b2` and the exact image/bundle digests above, and no VM/profile remained. This proves the launcher on that input and image; it does not establish results for external PR code, live App permissions, reviewer quality, hardware, or branch protection.

This is internal tooling. The reviewed `docs/spec/README.md` and `docs/spec/AUTHORING.md` have no applicable page/module spec IDs because product UI behavior is unchanged.

References: [GitHub webhook validation](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries), [GitHub reviews API](https://docs.github.com/en/rest/pulls/reviews), [Codex noninteractive guidance](https://learn.chatgpt.com/docs/non-interactive-mode), [Codex access tokens](https://learn.chatgpt.com/docs/enterprise/access-tokens).
