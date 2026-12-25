# Private PR review service

This service is an **inactive, review-only deployment candidate** for `cormoran/dya-studio`. It has no workflow, scheduled task, installed App, active webhook, live reviewer call, VM project execution, review publication, comment, or merge action in this PR. The service command refuses to run unless an operator supplies private configuration with `enabled: true`. No external PR content was sent to OpenAI during development.

## Boundaries

`scripts/pr-review/service.py serve` accepts only signed `pull_request` events with actions `opened`, `reopened`, `synchronize`, `ready_for_review`, or `edited`. It verifies GitHub's SHA-256 HMAC before parsing JSON, caps the request at 128 KiB, checks the repository name and numeric repository and installation IDs, and stores only the delivery UUID, PR number, head SHA, and base SHA in a SQLite queue. Its WAL uses `synchronous=FULL`; duplicate deliveries are idempotent and an altered replay conflicts. Processing claims one row under an immediate transaction. A crash after claiming leaves the job in `processing` for operator inspection; it is never silently retried. The private audit table records only bounded identifiers, decision codes, and time. Back up the state directory with owner-only access.

The worker has the App private key and read-scoped installation token. The webhook process needs only the webhook secret and queue path; use separate OS users and private config files in deployment. The configured App token requests `contents:read` and `pull_requests:read` for this one repository. The webhook handler does not forward event text to a model or Orca. Only the worker may acquire untrusted source, and only the fixed OpenAI Responses endpoint may receive it after explicit `allow_external_review: true`. The API request has `tools: []`, `store: false`, a strict JSON schema, a fixed model, and a 64 KiB total content cap. Model output is a veto or request for fixed extra checks; it grants no permissions. Orca may consume only the bounded `work-once` result fields after local schema validation, never the raw delivery, source, API response, or arbitrary model prose.

The worker reads `.github/pr-review.yml` from a locally trusted immutable main commit. It requires that commit in `origin/main` and matches the remote main ref before and after acquisition. It compares mutable PR file pages with immutable base/head compare data, verifies coherent merge base, counts, patch hunks, and stable PR head/base. For reviewable software changes it fetches complete UTF-8 old and new versions of every changed file by fixed commit SHA; missing, binary, renamed, oversized, or unsupported content defers. It repeats current main and PR identity reads after model review. Hardware paths remain `hardware_pending` for a maintainer-only SHA-bound handoff on `zmk-dev`; no automatic hardware action occurs.

`validation.py` defines a two-preset typed receipt for `vm-typecheck` and `vm-unit`, tied to the six-field commit identity and a trusted harness digest. The trusted operator must select the harness outside PR content. A real isolated VM must have one CPU, 2 GiB RAM, a 1,200 second total wall limit, 600 seconds per preset, no NIC, host mount, credentials, or devices, and must execute only fixed harness commands. Neither this PR nor the service runs that project VM path; the receipt verifier cannot establish that a self-reported VM was actually isolated. Accordingly every otherwise eligible candidate returns `static-review-only / vm_validation_unavailable`. PR-supplied workflows and scripts are never selected as a harness.

`approval.py` contains a separate deterministic writer contract: low-risk path policy, low-uncertainty/no-finding review, both fixed VM presets on the exact head, one pinned successful CI check name and App identity, fresh main and PR reads, and an explicit `commit_id` review. GitHub review creation is not atomic with a head update. Enabling this route requires separately verified branch protection that dismisses stale approvals and prevents the App from bypassing it. The service config rejects `approval_enabled: true` and never calls the writer. No approval, comment, or merge route is deployed here. Promotion requires review of the branch rule, main policy, trusted harness, check identity, and write-scoped App transport in a later change.

## Setup dependencies

Provision separately with owner authorization:

1. A dedicated GitHub App installed only on `cormoran/dya-studio`, with webhook secret, App ID, installation ID, repository ID, private key, and read-only contents/pull-request permissions. Do not use the owner's `gh` credential. Webhook activation is a separate action.
2. An isolated service host and private durable state directory, a TLS-terminating ingress forwarding unchanged request bytes to loopback `127.0.0.1:8787`, service supervision, backups, and restricted network egress. No deployed service is enabled by this PR.
3. Merge and review the policy on `main`, pin its exact commit in private configuration, and keep a trusted local `origin/main` ref current. Current main has no PR review policy, so live work defers until this is done.
4. An OpenAI API key and explicit operator opt-in for PR source leaving the host. The only approved provider endpoint is `https://api.openai.com/v1`; there is no endpoint override. Without opt-in, software work remains review-only.
5. For future validation and approval, a separately selected immutable VM image and trusted project harness, verified VM isolation and receipts, exact required CI check identity, and stale-approval branch protection. These are not present.

An example shape for private config follows; create actual values outside the checkout, owner-only `0600`, and keep `enabled`, `allow_external_review`, and `approval_enabled` false until separately authorized:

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
  "allow_external_review": false,
  "openai_key_file": "/private/openai-key",
  "model": "gpt-5.2-2025-12-11",
  "approval_enabled": false
}
```

The example IDs and SHA are placeholders and do not authorize a live service. Install `scripts/pr-review/requirements.txt` into a dedicated virtual environment. Run from a trusted checkout with `origin/main` available:

```sh
python3 scripts/pr-review/service.py work-once --config /private/service.json
python3 scripts/pr-review/service.py serve --config /private/service.json
```

The first command consumes at most one queued delivery and prints only fixed codes and identifiers. The second listens on loopback. Use separate process users and per-role secret files when deploying; this combined example config is for understanding the schema, not a least-privilege service unit.

## Operations and rollback

On a bad delivery, disable ingress and the service; inspect the private `jobs` and `audit` tables by delivery ID. A `processing` row after a crash requires a human to inspect current PR/main and decide whether to requeue; never delete audit history or replay the same delivery with altered data. Rotate App and webhook secrets through the secret manager, revoke the installation token or uninstall the App to deactivate intake, and remove service supervision. No repository rules or services are changed by this PR.

Tests use synthetic PR metadata, fixed source strings, fake API clients, and a temporary SQLite store. Run `python3 -m unittest discover -s scripts/pr-review -p 'test_*.py' -v` in an isolated development container. Tests cover replay, wrong installation, signatures, bounded input, moving commits and compare data, hostile model results, missing opt-in, routing, wrong VM SHA, and disabled publishing. The tests do not prove live GitHub App permissions, provider quality, production VM isolation, branch protection, or hardware behavior.

This is internal tooling. I reviewed `docs/spec/README.md` and `docs/spec/AUTHORING.md`; no page/module spec IDs apply because product UI behavior is unchanged.

References: [GitHub webhook validation](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries), [GitHub review API](https://docs.github.com/en/rest/pulls/reviews), [OpenAI Responses API](https://platform.openai.com/docs/api-reference/responses/create), [OpenAI structured outputs](https://platform.openai.com/docs/guides/structured-outputs).
