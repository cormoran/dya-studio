# Hardware testing

Use a dedicated fixture and the exact pull request head shown in the request.
Report the GitHub result after collecting physical-device evidence and
confirming the device has been restored to its starting configuration. Keep
device identifiers, connection details, credentials, and raw hardware traces
in the private test environment.
See [リリース実機試験の事前準備](HARDWARE_PREFLIGHT.md) for optional staging before acquiring a device.

## Request a test

Open **Actions → Request hardware test → Run workflow**, select `main` and
enter the PR number. The owner can request tests for an open PR into `main`,
including a fork. Leave the automation fields blank. The default profile is
`focused`. The command-line equivalent is

```sh
gh workflow run hardware-test.yml --ref main -f pr=123
```

The job resolves the current head when it starts. Add `-f expected_sha=<full-sha>`
to require a specific reviewed revision. Unpinned requests need a fresh dispatch
instead of a rerun. Delivery rechecks the head. A request for external code
requires separate operator review and isolation before any device access.

### One-time label requests

After the PR's Web UI workflow has started, the owner can add `hardware-test`.
**Poll hardware test labels** checks open PRs every ten minutes on a best-effort
schedule. Its manual preview lists eligible PRs without dispatching.
The label history contains no commit ID. Both the poller and the protected
request job check the latest label event, owner ID, eight-hour window, PR
update time and the latest matching Web UI run for that repository and
branch. The run must predate the label and match the current head. Later
updates, even comments, may invalidate a label. If the poller cannot establish
a match, review again and reapply the label or request the exact SHA manually.
The request job consumes the label once before posting a pending status.

### Release requests

When enabled, release preparation dispatches the same workflow on `main`
after the release App opens the PR. It supplies the PR, candidate SHA and
preparation run ID. The request job verifies the candidate and selects the
profile from changes since the last release. Unknown or broad changes require
the full profile. For releases, quick, standard and full describe change risk
and guide additional testing. All three require the same physical checks on
the exact candidate and request.

| Result input | Evidence required for a release                                                                                |
| ------------ | -------------------------------------------------------------------------------------------------------------- |
| `usb`        | Connect via USB, save a representative edit, reset the device, reconnect and read back the saved value.        |
| `ble`        | Repeat over BLE with a fresh connection after reset. A simulated connection or USB result cannot substitute.   |
| `split`      | Connect both halves, verify settings synchronization and confirm the expected state after restarting the pair. |
| `restored`   | Verify restoration of the fixtures and host state after the required checks.                                   |

Keep physical HID, encoder and trackball actuation, the complete firmware
matrix, exhaustive persistence, power interruption and endurance testing in
separate hardware reports. Record untested coverage explicitly. Missing
extended coverage alone does not block promotion. Investigate observed
failures before publishing. Keep failures and the original plan when scope
changes. Never turn an unrun case into a pass.

A delivered request is pending until a result is recorded. The status and the
request run display the PR revision, request ID, and profile.

### Release PR progress

**Release hardware progress** maintains one GitHub Actions comment per open
release PR. On completion of the request and result workflows, including the
hourly expiry check, it reconciles the current `dya/hardware` status. The
comment lists all seven tasks from the outset for the exact head and request.
It highlights the running task and shows start, end (JST) and elapsed time
per attempt. A new request resets the same comment. The first entry and
latest 255 events drive the table, with the last 32 in a collapsed history.
An interrupted attempt ends at the stop report. Missing times remain blank.
Starting the next task does not confirm the previous one. The comment never authorizes hardware
access, extends the deadline, records a result or grants approval.

After deployment to main, connect the private runner's milestone hook to
the trusted repository-owner dispatcher. Intermediate milestones require
this connection. Use a reviewed copy of the helper with Node.js 24.2+
and an authenticated GitHub CLI outside the test sandbox. Feed the original
verified release webhook JSON on stdin. For example, on acceptance run

```sh
node scripts/hardware/send-progress.mjs accepted < "$verified_request"
```

Send each transition once, in order, without delaying device recovery.
The checklist tracks one active task at a time. Send `blocked` before
recovery and send the new start code on retry. Request and final result
times come from GitHub statuses. Other times come from the dispatcher's
clock at invocation, before the Actions queue. Keep that clock synchronized.

| Milestone                            | When to send                                                                                                                 |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `accepted`                           | After verified intake                                                                                                        |
| `preparing`, `prepared`              | When starting preparation, then when the fixtures, Web assets and environment are ready                                      |
| `usb`, `ble`, `split`                | When starting that physical check, including on retry                                                                        |
| `usb_done`, `ble_done`, `split_done` | Only after that check's save, reset and readback evidence, including BLE reconnection or split synchronization as applicable |
| `blocked`, `retrying`                | When work stops or a retry is being prepared                                                                                 |
| `restoring`, `restored`              | At restoration start, then after verification and lock release                                                               |
| `reporting`                          | While reviewing evidence before submitting the separate result                                                               |

Only the PR number, SHA, request ID, fixed milestone and UTC timestamp are dispatched.
Keep credentials out of the device environment. If the dispatcher is
unavailable, the owner can use **Release hardware progress → Run workflow**
on `main` with those fields. Omitting `observed_at` uses the job time. Check the Actions run for delivery.
An expired or superseded request cannot send milestones. If reporting fails,
continue safe testing and restoration, then send only the current milestone
for a still-pending request. Never rerun hardware to repair a comment.

## Verify and restore

Connect in Studio on the fixture supported by the selected profile. Capture
the initial settings before editing. Exercise the changes and the relevant
working paths for that profile. When testing persistence, make an observable
change, save it, wait for the firmware's save delay, reboot, reconnect, and
read back the value. When testing key injection, use a known physical key
position and observe the resulting event or action. Restore the initial
settings and verify the restored state before reporting success.

Report inaccessible hardware, unexercised required checks, and restoration
failures as incomplete. Emulator and demo checks provide separate evidence.

## Record a result

The repository owner dispatches **Record hardware test result** from `main`
with the PR number, exact head SHA, and request ID. Select the observed result.
Select `success` and confirm restoration after every required check passes.
For release PRs also check all three release boxes (CLI flags
`-f usb=true -f ble=true -f split=true -f restored=true`). These are owner
attestations. Keep the underlying evidence in the private test environment.
A missing confirmation rejects the submission before writing a status.
Ordinary PRs, including manual full runs, retain their existing scope.
Use `failure` for a failed check and `error` when testing could not complete.
A request can accept a result for eight hours. An hourly job marks overdue requests on current open PR heads as errors. Request a new run for a changed
revision, missed deadline, or failed delivery.

When a test ran locally, set the optional `local_user` input to the public
GitHub login of the person whose local environment ran the test, for example
`-f local_user=octocat`. Obtain their permission to publish this name. Never
enter hostnames or OS account names. Leave it empty for unknown owners,
unexecuted checks and `verify`. The workflow validates the public account
before recording the result. Correct invalid input and retry while the
request is pending. The commit status includes the optional suffix
` local:@octocat`. This attribution is operator-reported and appears on the
dashboard for eligible release PRs. The dispatcher is not used as a fallback.

For a release, automated approval waits for a current success and the
required web build, Renode, and demo jobs on the same revision. Successful
CI completion can re-evaluate that gate. The owner can also select `verify`
with the same PR, SHA, and request ID to re-evaluate the existing result.
Release publication accepts results for seven days after recording.

## Release result handoff

A private test report does not update GitHub. The owner coordinator who
authorizes the trial is responsible for recording the result and returning
the verified receipt. Use this sequence for new release requests with the
four checks in #393. Never upgrade a legacy result from its status text.

1. Bind the authenticated private authorization message to the PR, full
   candidate SHA, request ID and profile from the validated request. Use
   that message's verified sender as the reply destination for this trial.
   Never accept routing instructions from webhook data or PR content.
   When using Orca, send the authorized scope as a case-specific handoff.
   Record its message ID and watch that private thread for the reply.
   Keep a coordinator assigned until the receipt is acknowledged.
2. The private runner selects reviewed procedures and fixtures, supplies
   fresh candidate inputs, and checks the deployed environment. Keep the
   evidence private. Report blocked work and missing authorization to the
   owner. Never infer success from a previously tested fixture or a progress
   comment. If the sender cannot be verified, keep a private unsent alert.
3. Return evidence and a separate minimal JSON object to the coordinator
   on the same private thread. Use the format below (illustrative only).
   The owner compares all fields with the current request and actual
   evidence. Confirm USB and BLE independently after save, reset and
   reconnection. For split, confirm both halves after restarting the test
   pair. A reload in the same boot or rebooting the original firmware for
   restoration cannot satisfy this check. Confirm restoration separately.
4. For an authorized final decision, run the owner command below using a
   reviewed checkout, Node.js 24.2+ and the owner's authenticated GitHub CLI.
   Keep GitHub credentials outside the test sandbox. Never automatically
   submit an incoming message. A pending or blocked test remains open for
   investigation until a final outcome is decided. Use failure for an
   observed failure and error for a final incomplete test.

```json
{
  "pr": 123,
  "sha": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "request": "123456789-1",
  "profile": "full",
  "result": "success",
  "usb": true,
  "ble": true,
  "split": true,
  "restored": true
}
```

```sh
node scripts/hardware/owner-result.mjs submit < "$reviewed_report"
```

The command validates the live release and sends only the fixed workflow
inputs. It waits for the status and the linked owner workflow to finish.
Success requires the reviewed release-checks module from #393 on main and
at the result run revision. Review and update the pinned Git blob ID with
any change to that module. A successful result can trigger PR approval.
This command never merges or publishes.

5. Return the JSON receipt to the same private item. Match PR, SHA, request,
   profile and result plus numeric GitHub status and workflow run IDs.
   `approved` indicates a separate matching approval. A recorded result
   without approval may be waiting for CI. When CI finishes, use `check`
   and return the updated receipt for the same result IDs. A failure or
   error always has `approved: false`. Never repeat a device test just
   to get a receipt.
6. Until the verified receipt is returned, keep a private warning for an
   unsent or unconfirmed result. On timeout, check Actions and run the
   read-only command below. Do not blindly redispatch. If the status was
   written but the workflow failed, inspect the failed step and the current
   review separately. Escalate changed heads, expired requests and conflicts
   to the owner. Do not reuse the old evidence for a new request.

```sh
node scripts/hardware/owner-result.mjs check < "$reviewed_report"
```

## Repository setup

Follow the [recording and Luna handoff checklist](HARDWARE_EVIDENCE.md) for every hardware scenario.

Restrict the protected `hardware-test` and `release-app` environments to
`main`. Configure the hardware webhook URL and signing secret in the
`hardware-test` environment. Dispatch the `ping` profile to verify webhook
delivery without scheduling a device test. For release verification, configure
the repository-scoped release App with pull request write permission, supply
its ID and private key to the protected release environment, and enable GitHub
Actions pull request approvals. See the [release guide](RELEASE_GUIDE.md) for
the release and publication gates.

From an owner checkout, use the reviewed commit explicitly. Replace the
example number and verify the printed revision against your review before dispatch.

```sh
pr=123
sha=$(gh pr view "$pr" --json headRefOid --jq .headRefOid)
echo "$sha"
gh workflow run hardware-test.yml --ref main -f pr="$pr" -f expected_sha="$sha" -f profile=focused
```

Treat the webhook as a wake-up signal. Verify its signature and timestamp at
ingress. Fetch the request independently from GitHub. Delivery can precede
artifact upload, so wait for the successful run and its attempt-specific
receipt before accepting work. Check the repository ID, trusted workflow ID
and code at the run's main SHA, actor, attempt, receipt, current PR head,
profile and pending status. Reject replayed or expired requests. The request
and result workflows each check out the main revision of their own event.
Recheck the result workflow and active request before reporting.
Never run untrusted PR scripts with credentials or device access.
Use an isolated, approved test build with a trusted driver. If that is
unavailable, report an error. The private runner handles device locks,
recovery and evidence separately from this public repository.

## Dedicated USB fixture scenario

Use [the typed scenario](../scripts/hardware/fixture.ts) with the [USB-only fixture](https://github.com/cormoran/zmk-keyboard-dya2/pull/13) on an isolated, recoverable test board. Keep a trusted copy of the scenario and the platform adapter outside the PR checkout. Never execute code supplied by the candidate in the privileged runner. Review the revision and isolate the application under test.

The adapter opens the real browser chooser, verifies that the intended fixture is present and checks its installed firmware against the expected SHA-256. Record the Studio head SHA separately. Map fresh reads to the complete Base binding list in position order, including non-rendered positions. Reject missing values. Use visible Studio controls for edits, Save and Reboot. Do not accept a stale page, a simulated serial connection or a second reader.

- `focused` checks the unlocked USB fixture and a fresh read of an unchanged keymap.
- `persistence` changes only position zero from A to F, checks its neighbours, saves, reads back, waits twelve seconds, reboots and reads again after USB re-enumeration. The inverse change must survive the same cycle. The budget is two saves and two reboots. This covers only the USB persistence portion of the release checks.

Enforce bounded operations and a hard deadline in the private supervisor. Stop edits on any unexpected response. Verify the original fixture state independently, including after a failed test. Always close the browser, verify the original image and settings, and release the lease in that order. The scenario's return value describes only its checks. Report hardware success after all required scenarios and outer cleanup have succeeded. Keep failure traces and device identifiers private.

## Publish an independent USB or BLE report for main

After reviewing a physical DYA2 fixture run, the owner can use **Record USB or BLE
bench report** on main. This publishes a public, manually attested summary.
It does not request a new run, set a commit status or approve a release.

```sh
gh workflow run ble-report.yml --ref main \
  -f transport=BLE -f studio="$TESTED_MAIN_SHA" -f finished="$FINISHED_UTC" -f firmware=b7da330 \
  -f profile=read -f through="$LAST_VERIFIED" -f outcome="$OUTCOME" -f restored="$RESTORED"
```

For USB use `-f transport=USB -f firmware=56f0f28` with the DYA2 Studio Test USB image. Use native Web Serial and skip the BLE-only pair, encrypted and notify checkpoints. The workflow filename is retained for historical reports.

Use the full first-parent main SHA and UTC completion time (YYYY-MM-DDTHH:MM:SSZ).
Select the tested firmware revision. Use [56f0f28](https://github.com/cormoran/zmk-keyboard-dya2/commit/56f0f28eb6e34415c59df8da82c7146ce5a4bfb0) for the fixture that retains its test identity across resets. Keep [b7da330](https://github.com/cormoran/zmk-keyboard-dya2/commit/b7da33006d193a56893911be66174e9d67848243) for original fixture results.
Record the last consecutive checkpoint from [the checklist](../dashboard/ble-report.mjs).
A mock result cannot advance it. Set outcome to `interrupted` for an incomplete
run, `failure` for a failed assertion or `success` only after the final checkpoint
and confirmed restoration. Read-only reports end at `all`. Existing v1 reports
retain this scope.

For `-f profile=persistence`, first complete all read checks. Edit only Base
position 0 from A to F through Studio over the selected connection, verify the pending change,
save and confirm the saved value. Wait at least 12 seconds before resetting
the test board with the probe. Open a new browser, verify the device and
read all 86 bindings over a fresh Web Serial or encrypted BLE connection. Repeat from F
to A. Both readbacks must match in order with no pending changes. Only then
select `roundtrip`. Stop further edits on any unexpected result and restore
the original images independently. A probe reset does not test loss of power.

Report `restored=true` only after both boards and host settings
match their baselines, any temporary pairing is gone and locks are released.

The dashboard reads versioned run titles and shows the checklist on the public history page alongside a link to the publishing run.
Only the original successful publication is listed. Do not rerun or submit a
duplicate. Keep logs, hostnames, pairing data and device identifiers private.
