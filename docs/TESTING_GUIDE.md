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
- Demo verification keeps synthetic videos on failure for ordinary PRs and for all trials on main, scheduled, manual and automated release runs. Only sanitized Demo timelines from trusted runs are eligible for the public dashboard. Never include real device traces or credentials. The dashboard Worker stops serving clips after seven days. The deployment environment can archive the validated main Demo report and clips in a private R2 bucket with a seven-day lifecycle. Configure `TEST_EVIDENCE_BUCKET` and object write access. Archiving runs independently of dashboard publication for matching Demo completion events. Inspect the archive step separately from the deployment.
- **Keyboard compatibility** selects one upstream central half daily, oldest attempt first. Dispatch with model=auto or a specific shield. The rolling Actions artifact retains last attempt and last success, including both revisions. Missing history starts a new rotation. Failure video is retained for seven days when available. This uses an unlocked test build and emulated USB. Split radio, physical switches and post-reboot persistence remain separate checks.

```sh
VITE_BASE=/ npm run build
cd e2e/renode
RECORD_ALL=1 npx playwright test --config playwright.demo.config.ts
```

**Author firmware compatibility** rotates through five pinned product configurations. Corne Wireless uses Auto Shift, so its check verifies the 36-position layout after connecting. Lily58 exercises the Q binding through save and reload. Halcyon Kyria and moNa2 v2 check the device name, unlock prompt and cancellation in Renode, without the wireless halves or keymap edits. The moNa2 central uses a simulated PMW3610 with its own CS and IRQ wiring. This does not verify pointer motion. DYA Dash V3 verifies the firmware build only. The workflow archives both the requested west revisions and their resolved commits with the ELF. It reuses a build for the same model, build scripts and container digest only after checking moving branches and tags against the frozen commits. A missing or unverifiable dependency triggers a fresh build. It never flashes a device.
