# WebSerial ⇄ Renode end-to-end

Run the **real dya-studio** in a headless browser and have it **fully connect** to
**real ZMK firmware** running in the [Renode](https://renode.io) emulator over the
**WebSerial** API — with no hardware, in CI.

## What this proves

The built dya-studio app, in headless Chromium, using the real
`@zmkfirmware/zmk-studio-ts-client` serial transport (unchanged), completes its
full Studio connect handshake against real firmware emulated in Renode and reaches
the **connected screen** (the device's own name appears in the app header). The
DUT is the exact hardware-flashable `studio-rpc-usb-uart` image; its Studio RPC
rides the **emulated USB CDC-ACM**, so it is the same transport class the browser
uses on real hardware.

```
dya-studio (dist, headless Chromium)
   │  navigator.serial  ← injected shim: real API surface, ts-client unchanged
   ▼  WebSocket
bridge.mjs (Node)  ──raw TCP (transparent bytes)──▶  renode_serve.py relay
                                                          │  (Studio CDC bytes)
                                    DualCdcAcmBridge USB host ⇄ NRF_USBD_Full
                                                          │
                                                   real ZMK fw.elf in Renode
```

Everything except the browser↔OS serial-driver layer is real: the app, the
transport, the RPC/protobuf framing, and the firmware. Only the last-mile serial
driver is replaced by a WebSocket — there is no serial device in CI anyway.

## Why USB CDC

Renode's nRF52840 **UARTE TX-IRQ model stalls partway through any Studio reply of
~≥30 framed bytes**, and the app's full connect fetches replies far larger than
that — so a UART-based Studio transport can only round-trip a bare
`GetDeviceInfo` and never reaches the connected screen.

zmk-west-commands' **usb mode** (NRF_USBD_Full + DualCdcAcmBridge) has no such
limit — it drains large device→host bursts — so this harness boots the exact
hardware-flashable `studio-rpc-usb-uart` image and asserts the app reaches the
**fully-connected** screen. `renode_serve.py` attaches the USB CDC bridge via the
zmk-west-commands harness and relays the Studio CDC byte stream over a plain TCP
socket (`RPC_PORT`) that the Node bridge speaks to, unchanged.

## Files

| file                    | role                                                                                                                                                                                                                                                                   |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `renode_serve.py`       | boots the real DUT ELF on the zmk-west-commands USB platform, attaches the DualCdcAcmBridge, and relays the Studio USB-CDC byte stream as a TCP socket (`RPC_PORT`). Drains the console CDC + UART console so the firmware never back-pressures on an unread terminal. |
| `bridge.mjs`            | transparent WebSocket ⇄ TCP byte pipe (the browser can't open raw TCP); the single client of the relay.                                                                                                                                                                |
| `serial-shim.mjs`       | injects a `navigator.serial` shim implementing only the SerialPort surface the ts-client uses, bridged to the WebSocket.                                                                                                                                               |
| `serve.mjs`             | dependency-free static server for the built `dist/`.                                                                                                                                                                                                                   |
| `tests/connect.spec.ts` | Playwright: clicks the real "Connect via USB" button, asserts the device name round-trips **and** the app reaches the connected screen.                                                                                                                                |
| `tests/keymap.spec.ts`  | Playwright: opens the **Keymap** tab, asserts the keymap + per-key behaviors render, then does a real behavior edit round-trip (reassign a key via the behavior picker → save to device → re-read). Needs the **unlocked** DUT (see `firmware/README.md`).             |
| `firmware/README.md`    | how each DUT firmware (e.g. the `official-unlocked` image the Keymap test needs) is built — the reproducible recipes behind the CI firmware matrix.                                                                                                                    |
| `run-local.sh`          | orchestrates renode_serve → bridge → Playwright (extra args pass through to `playwright test`, so you can target one spec).                                                                                                                                            |
| `run-exploratory.sh`    | keeps Renode → bridge → built app running for an interactive, firmware-backed browser exploration session.                                                                                                                                                             |

## Run locally

```bash
# prerequisites:
#   - Renode 1.16.1 at ~/.renode/1.16.1
#   - a checkout of cormoran/zmk-west-commands (for the Renode harness)
#   - a built dist/ (npm run build at the repo root)
#   - a real studio-rpc-usb-uart DUT ELF. Build one from zmk-west-commands:
#       west init -l . --mf scripts/west-test-standalone.yml
#       west update --narrow && west zephyr-export
#       west zmk-build tests/zmk-config --build-yaml tests/zmk-config/build-ble.yaml -af ble -d build
#     -> build/ble/zephyr/zmk.elf (advertises the name "Renode")
cd e2e/renode
npm install && npx playwright install chromium
ZMK_WC_RENODE_LIB=/path/to/zmk-west-commands/scripts/lib/renode \
DEVICE_NAME=Renode \
  bash run-local.sh /path/to/build/ble/zephyr/zmk.elf
E2E_DEBUG=1 ...   # verbose page/shim/bridge byte logging
```

## Startup readiness and recovery

`run-local.sh` requires both `RPC_PORT` and `RENODE_READY` before it starts the
bridge or Playwright. If the Renode service exits before readiness (for example,
an internal UART socket connection times out), it boots a fresh service once.
Readiness timeouts while the service is alive and bridge/test failures remain
failures; this startup retry does not replay browser actions. Failed startup
stdout/stderr are preserved in separate `startup-results/attempt-*` directories,
and CI uploads them even when the second startup succeeds. A second early exit
fails the run. The exact cause of the intermittent UART refusal in
[issue #235](https://github.com/cormoran/dya-studio/issues/235) remains undetermined.

The startup orchestration regression checks run without Renode or a browser:

```bash
python3 -m unittest discover -s e2e/renode/tests/harness -p 'test_*.py'
```

## Explore interactively against Renode

Build the app once, then keep the Renode services running in one terminal. Use
an unlocked DUT so the editing tabs are available:

```bash
npm run build
ZMK_WC_RENODE_LIB=/path/to/zmk-west-commands/scripts/lib/renode \
DEVICE_NAME=Renode \
  bash e2e/renode/run-exploratory.sh /path/to/zmk.elf
```

On macOS, install the Apple Silicon Renode **1.16.1** release and set
`RENODE_BIN` to its launcher (for an app install, typically
`/Applications/Renode.app/Contents/MacOS/renode`). The harness auto-installer
is Linux-only, and its custom USB model is not compatible with Renode 1.17.0.
The script prints `APP_URL` and `SERIAL_SHIM_URL` when all three services are
ready.

The browser context must install the WebSerial shim before its first navigation
to `APP_URL`. With `playwright-cli`, open a blank page, show its dashboard, then
bootstrap that same page (replace the URLs if custom ports were used):

```bash
playwright-cli -s=renode-explore open about:blank
playwright-cli -s=renode-explore show
playwright-cli -s=renode-explore run-code 'async page => { const response = await page.request.get("http://127.0.0.1:4173/__renode__/serial-shim.js"); const shim = await response.text(); await page.addInitScript(shim); await page.goto("http://127.0.0.1:4173"); }'
playwright-cli -s=renode-explore snapshot
```

Closing or reloading the page can create another Studio connection. Prefer one
browser context and one connection per Renode boot; always restart the harness
before a new dya2 connection. Stop `run-exploratory.sh` after closing that
browser session. See the repository `renode-exploratory-test` skill for target
selection, evidence, restoration, and reporting rules.

CI builds the web app once and shares its dist across all Renode jobs.
Each DUT still runs `west update` to resolve moving branches. An exact match
on config commit, frozen manifest, toolchain digest, build commands and
vendored firmware inputs skips compilation of both halves. Bump the `dut-v1`
cache prefix when changing build steps outside these inputs. The daily
default-branch run seeds caches that PRs can read.

CI wiring lives in `.github/workflows/renode-webserial-e2e.yml` (builds the real
DUT from zmk-west-commands' fixtures, then runs this). It runs on all Dependabot
PRs, other PRs that change app source (`src/`), public assets, protobuf inputs,
app dependency/build configuration, Renode files, the Actions lockfile or the workflow (excluding
demo-only developer-guide captures), manual dispatch, and every day at 18:00 JST. PR scope
is checked before building firmware; the PR author determines Dependabot status,
including when another user reruns the workflow. A failure creates or updates one
open `renode-webserial-e2e` Issue with links to the failed job logs, except for
fork and Dependabot PRs whose tokens cannot write issues. To point at
a real dya keyboard, build its own `studio-rpc-usb-uart` firmware and set
`DEVICE_NAME` to its keyboard name.

All three DUTs gate scoped PRs, scheduled runs and manual runs. Non-split
DYA2 distributes active spec files round-robin across two runners. Both
shards must pass for the combined DYA2 check to pass.

Wired split runs the same active files with both halves booted from the
standard firmware builds. Both DYA2 suites keep watchdog freeze detection
enabled. If startup exhausts the harness retry or readiness timeout (exit
75), the wired-split job fails and uploads diagnostics. Browser failures
still get the usual per-spec retry.

App and Playwright dependencies are installed from their lockfiles with `npm ci`.
`npm-ci.sh` retries once after a transient network error (including a nested
`ECONNRESET` during Git dependency preparation); dependency, lockfile and build
errors fail immediately. Failed install logs are retained in `install-results/`
and uploaded even if the retry succeeds. Browser failures are not retried by
this installer. Scope regressions are checked by
`node --test scripts/renode-workflow.test.mjs`; install recovery and startup
orchestration are checked by
`python3 -m unittest discover -s e2e/renode/tests/harness -p 'test_*.py'`.

## Toward the real flashable image over a real OS serial port (next step)

This harness drives the DUT's USB CDC through Renode's in-emulator DualCdcAcmBridge
and relays it to the browser over a WebSocket shim. The last fidelity step would be to
export that emulated USB device to the host OS as a real `/dev/ttyACM*` (e.g. via
USB/IP) so an **unshimmed** `navigator.serial` opens it — removing the shim
entirely. That is a zmk-west-commands concern and is untested here.
