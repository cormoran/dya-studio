# Testing Guide for Coding Agents

See the proposed [release test design](RELEASE_TEST_DESIGN.md) for specification coverage, firmware persistence, and hardware automation. The plan is not yet a release requirement.

For browser-based exploratory testing, start with the [product specifications](spec/README.md) and [exploratory UI testing guide](spec/EXPLORATORY_TESTING.md). Unit tests below complement browser observations; neither should be reported as the other. Run `npm run spec:check` when editing specifications.

```bash
npm test                  # Run tests
npm run test:watch        # Watch mode
npm run test:coverage     # Coverage
```

## GitHub Actions maintenance

After adding a workflow or changing `uses:`, run `gh actions-lock` (install once with `gh extension install github/gh-actions-lock`). Review and commit the workflow changes and `.github/workflows/actions.lock` together. Run `gh actions-lock --verify` to reproduce the CI check.

Set `retention-days: 1` for job handoffs and large artifacts. Keep reports and rolling history for at most seven days. The daily compatibility job starts a fresh rotation if its previous snapshot expires.

## Basic Pattern

```tsx
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

describe("MyComponent", () => {
  test("does something", async () => {
    const user = userEvent.setup();
    render(<MyComponent />);

    await user.click(screen.getByRole("button"));

    expect(screen.getByText("Result")).toBeInTheDocument();
  });
});
```

## ZMK Mocking

```tsx
import { setupZMKMocks } from "@cormoran/zmk-studio-react-hook/testing";

let mocks: ReturnType<typeof setupZMKMocks>;
beforeEach(() => {
  mocks = setupZMKMocks();
});

// Success
mocks.mockSuccessfulConnection({ deviceName: "Test" });

// Error
mocks.mockFailedConnection("Error message");
```

## Rules

- Use semantic queries: `getByRole`, `getByLabelText`, `getByText`
- Use `userEvent`, not `fireEvent`
- Wait with `waitFor()` or `findBy*`
- Reset mocks in `beforeEach()`
- Test behavior, not implementation

## Keeping tests useful

For an explicitly requested test-code review, use the repository
[`test-code-review` skill](../.agents/skills/test-code-review/SKILL.md).
It is not an automatic feature-work step and maintains reusable review knowledge
after each requested run.

- Keep distinct success, failure, cancellation, persistence, and boundary cases.
  Remove a case only when another assertion covers the same contract; a lower
  test count alone is not an improvement.
- Prefer assertions on observable values and effects over existence checks,
  copied implementation logic, or decorative CSS classes. Keep accessibility
  and functional layout contracts explicit.
- Share repeated setup within a suite; use `it.each` when only inputs and
  expected outputs differ. Avoid helpers that hide the action being tested.
- Wait for an observable completion signal. For debounce/timeout contracts,
  advance fake timers within `act` rather than sleeping for wall-clock time.
- Restore spies and global overrides after each test. Do not silence all console
  errors to hide missing environment mocks or unfinished React updates.

Coverage includes application code and excludes generated protobuf codecs,
mock modules, setup, and test helpers. A coverage percentage is not evidence of
assertion quality or browser/firmware behavior.

Renode product tests use `e2e/renode/playwright.config.ts`. Developer-guide image
generation is excluded from that suite and has a separate configuration. Run it
only with `npm run screenshots:developer-guide` in `e2e/renode`; existing assets
must be deliberately moved before recapturing. `playwright test --list` checks
discovery only and does not verify a firmware-backed flow.

## Patterns

**Context:**

```tsx
const mock = { isConnected: true };
render(
  <Ctx.Provider value={mock}>
    <Component />
  </Ctx.Provider>,
);
```

**Hooks:**

```tsx
const { result } = renderHook(() => useHook());
await act(async () => {
  await result.current.fn();
});
```

**Mock Components:**

```tsx
jest.mock("../../hooks/useHook");
const mockHook = useHook as jest.MockedFunction<typeof useHook>;
mockHook.mockReturnValue({ data: [] });
```

## ZMK Helpers

```tsx
import {
  setupZMKMocks,
  createMockZMKApp,
  ZMKAppProvider,
} from "@cormoran/zmk-studio-react-hook/testing";
```

## Files

```
components/
  Component.tsx
  __tests__/Component.test.tsx
```

## Release verification

- See [hardware testing](HARDWARE_TESTING.md) for opt-in device requests. A delivery receipt alone proves no device behavior.
- For the [test dashboard](spec/pages/test-dashboard.md), use the deployment URL from the **Deploy test dashboard** workflow. It publishes independently of Studio on main updates and after test completion. The time shown belongs to the snapshot. Check each result's SHA, including the recording source.
- To reproduce Demo verification after installing root and e2e/renode dependencies and Chromium, run the commands below. The timeline under e2e/renode/playwright-report/timeline contains test steps linked to specification IDs. Demo checks reconnect and disconnect, idle timeout, output priority, keymap discard, save and reload, X inversion and the floating input test. Register each new spec ID in `e2e/renode/demo/spec-steps.ts`. The dashboard groups observed steps by ID and links to the exact specification revision. Observations are partial evidence. It cannot prove flash persistence.
- Demo verification records steps only. Archive the sanitized timeline in private R2. See [hardware evidence](HARDWARE_EVIDENCE.md) for public scenario recordings and bucket setup.
- **Keyboard compatibility** selects one upstream central half daily, oldest attempt first. Dispatch with model=auto or a specific shield. The rolling Actions artifact retains last attempt and last success, including both revisions. Missing history starts a new rotation. Failure video is retained for seven days when available. This uses an unlocked test build and emulated USB. Split radio, physical switches and post-reboot persistence remain separate checks.

```sh
VITE_BASE=/ npm run build
cd e2e/renode
npx playwright test --config playwright.demo.config.ts
```

### Author firmware compatibility

[Author firmware compatibility](https://github.com/cormoran/dya-studio/actions/workflows/author-config.yml) runs one scheduled profile daily. Changes to its workflow or build scripts also run the automatic profiles and the existing Corne Wireless, Lily58 and Kyria Renode cases. The scheduled rotation includes the existing cases and the DYA Dash V3 build.

Select a specific `model` in **Run workflow** to build that profile on demand. The [profile catalog](../scripts/author-config/profiles.json) pins the author's revision and records the central build target. A build checks that the firmware compiles with Studio enabled. Renode results verify the app interaction listed below. These runs never flash a device.

| Connection name  | Author firmware                                                                                                                  | Workflow model         | Coverage                 |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------- | ---------------------- | ------------------------ |
| Aerogu34         | [t-ogura/zmk-keyboard-aerogu34](https://github.com/t-ogura/zmk-keyboard-aerogu34)                                                | `aerogu34`             | On-demand build          |
| AKKB46           | [`zmk-config-akkb46` mentioned by amgskobo](https://github.com/amgskobo/zmk-iqs7211e-driver/pull/17) (public source unavailable) | —                      | Manual device check      |
| CLine38          | [takamaru-fpv/zmk_config_CLine38](https://github.com/takamaru-fpv/zmk_config_CLine38)                                            | `cline38`              | On-demand build          |
| CLine46          | [takamaru-fpv/zmk_config_CLine46](https://github.com/takamaru-fpv/zmk_config_CLine46)                                            | `cline46`              | Automatic build          |
| DYA2             | [cormoran/zmk-keyboard-dya2](https://github.com/cormoran/zmk-keyboard-dya2)                                                      | `dya2`                 | Automatic build          |
| E_Solfe-Dongle   | [a741725193/zmk-sofle-dongle](https://github.com/a741725193/zmk-sofle-dongle)                                                    | `eyelash-sofle-dongle` | On-demand build          |
| Eyelash Corne    | [a741725193/zmk-new_corne](https://github.com/a741725193/zmk-new_corne)                                                          | `eyelash-corne`        | Automatic build + Renode |
| Eyelash Sofle    | [a741725193/zmk-sofle](https://github.com/a741725193/zmk-sofle)                                                                  | `eyelash-sofle`        | Automatic build + Renode |
| Eyelash Solfe    | [a741725193/zmk-sofle-oled](https://github.com/a741725193/zmk-sofle-oled)                                                        | `eyelash-solfe`        | On-demand build          |
| FrostOrtho       | [imo00o/zmk-config-FrostOrtho](https://github.com/imo00o/zmk-config-FrostOrtho)                                                  | `frostortho`           | On-demand build          |
| LiNEA40          | [keyfreaks/zmk-config-LiNEA40](https://github.com/keyfreaks/zmk-config-LiNEA40)                                                  | `linea40`              | Automatic build          |
| LisM             | [4mplelab/zmk-config-LisM](https://github.com/4mplelab/zmk-config-LisM)                                                          | `lism`                 | Automatic build          |
| MeKaBu           | [te9no/zmk-config-MKB2](https://github.com/te9no/zmk-config-MKB2)                                                                | `mekabu`               | On-demand build          |
| mona2 (moNa2 v2) | [sayu-hub/zmk-config-moNa2-v2](https://github.com/sayu-hub/zmk-config-moNa2-v2)                                                  | `mona2`                | Automatic build + Renode |
| offsetkey        | [a741725193/zmk-config-offsetkey](https://github.com/a741725193/zmk-config-offsetkey)                                            | `offsetkey`            | On-demand build          |
| roBa             | [kumamuk-git/zmk-config-roBa](https://github.com/kumamuk-git/zmk-config-roBa)                                                    | `roba`                 | Automatic build          |
| torabo-tsuki     | [sekigon-gonnoc/zmk-keyboard-torabo-tsuki](https://github.com/sekigon-gonnoc/zmk-keyboard-torabo-tsuki)                          | `torabo-tsuki`         | Automatic build          |
| Velvet46         | [a741725193/zmk-config-elashvelvet](https://github.com/a741725193/zmk-config-elashvelvet)                                        | `velvet46`             | Automatic build          |

The [original Sofle project by Josef Adamcik](https://github.com/josefadamcik/SofleKeyboard) documents QMK. For the Eyelash Sofle variant, the [retailer’s product page](https://metakeebs.com/products/eyelash-low-profile-sofle-split-keyboard) and [seller’s ZMK manual](https://ae01.alicdn.com/kf/Sbc83135157ca4947ae3bbaf22d9c07fbM.pdf#page=1) point to the `a741725193/zmk-sofle` fork. The firmware connection name `Eyelash Solfe` matches the separate OLED configuration. The seller’s manual lists `zmk-sofle-dongle` for the dongle-central model. The torabo-tsuki profile uses the author's experimental ZMK port with the right half as central.

To check AKKB46, connect a device with its installed firmware to Studio over its supported transport. Record the firmware version when available, the name shown in Studio, whether the keymap loads and whether Studio can reconnect after disconnecting. If editing is supported, change a single binding, save, reconnect, verify the binding and then restore it. Record a missing device, unavailable transport or missing editing capability with the result.

Eyelash Sofle and Eyelash Corne check the Studio USB connection and keymap display in Renode. The Velvet46 build passes. Its USB CDC did not enumerate in two startup attempts on the current nice!nano platform, so its profile reports build coverage. Corne Wireless checks the 36-position layout after connecting. Lily58 checks a Q binding through save and reload. Halcyon Kyria and moNa2 v2 check the device name, unlock prompt and cancellation. The moNa2 central uses a simulated PMW3610 with its own CS and IRQ wiring. Split radio, pointer motion and physical switches require separate verification.

Each artifact contains the ELF, device name, author SHA, requested west revisions and resolved commits. The workflow reuses a build for the same model, catalog, scripts and container digest after checking moving refs against the frozen commits. A missing or unverifiable dependency triggers a fresh build.

#### CI isolation

Author firmware jobs use disposable GitHub-hosted runners with `contents: read`. The workflow passes no repository or deployment secrets and disables persisted checkout credentials. GitHub’s artifact and cache actions run outside the author-code containers.

The dependency container fetches public Git repositories over HTTPS. The compilation and Renode containers have no external network. Playwright, the serial bridge and Renode communicate over loopback inside the test container. All three containers run as a non-root UID with a read-only root filesystem, dropped capabilities and explicit mounts. They receive no runner command files, checkout credentials, Docker socket or hardware devices. The runner only exports the expected firmware files and regular failure videos from the staging mounts. This isolates the author inputs from CI credentials within the limits of container isolation on an ephemeral runner.
