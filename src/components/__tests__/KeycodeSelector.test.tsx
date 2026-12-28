import { RuntimeBehaviorContext } from "../../contexts/RuntimeBehaviorContext";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRuntimeTapDance } from "../../hooks/useRuntimeTapDance";
import { KeycodeSelector } from "../KeycodeSelector";
import { KeycodeValueSelector } from "../KeycodeValueSelector";
import { BEHAVIORS } from "../../lib/transport/behaviors";
import { getBehaviorMetadata } from "../../lib/behaviorMetadata";
import { translate } from "../../i18n/translations";
import { combineWithModifiers, MODIFIER_FLAGS } from "../../lib/keycodes";

const mockMacroRuntime = {
  isAvailable: true,
  macros: [],
  error: null,
  isLoading: false,
  loadMacros: jest.fn(),
  createMacro: jest.fn(),
  getMacroSlot: jest.fn(),
};
jest.mock("../../hooks/useRuntimeMacro", () => ({
  useRuntimeMacro: () => mockMacroRuntime,
}));

const mockTapDanceRuntime = {
  isAvailable: true,
  entries: [
    {
      index: 7,
      name: "Alphabet",
      config: { singleBinding: { behaviorId: 10, param1: 0x70004, param2: 0 } },
    },
    {
      index: 42,
      name: "Navigation",
      config: { singleBinding: { behaviorId: 10, param1: 0x70007, param2: 0 } },
    },
  ],
  globalSettings: { apiVersion: 2, maxEntries: 16, maxNameLength: 24 },
  hasUnsavedChanges: false,
  busy: false,
  error: null,
  revision: 0,
  load: jest.fn(),
  save: jest.fn(),
  create: jest.fn(),
};
jest.mock("../../hooks/useRuntimeTapDance", () => ({
  useRuntimeTapDance: jest.fn(() => mockTapDanceRuntime),
}));

beforeEach(() => localStorage.clear());

it("localizes every standard behavior parameter explanation", () => {
  const names = [
    "Key Press",
    "Momentary Layer",
    "To Layer",
    "Toggle Layer",
    "Layer-Tap",
    "Mod-Tap",
    "Runtime Macro",
    "Key Toggle",
    "Sticky Key",
    "Sticky Layer",
    "Mouse Key Press",
    "Mouse Move",
    "Mouse Scroll",
    "Bluetooth",
    "Output Selection",
  ];
  for (const name of names) {
    const metadata = getBehaviorMetadata(name)!;
    for (const description of [
      metadata.param1Description,
      metadata.param2Description,
    ]) {
      if (!description) continue;
      expect(translate("ja", description)).not.toBe(description);
      expect(translate("zh", description)).not.toBe(description);
    }
  }
});

it("defaults to the keyboard layout with collapsed modifiers and no search", async () => {
  const user = userEvent.setup();
  render(<KeycodeValueSelector value={0x70004} onChange={jest.fn()} compact />);
  expect(
    screen.getByRole("button", { name: "Show keycodes by category" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Show keycodes by category" }),
  ).toHaveClass(
    "text-[var(--color-text-muted)]",
    "border-[var(--color-border)]",
  );
  expect(
    screen.getByText(
      "For other keys, use the category button at the top right",
    ),
  ).toBeInTheDocument();
  expect(
    screen.queryByPlaceholderText("Search keycodes..."),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "LCtrl" }),
  ).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Modifiers" }));
  expect(screen.getByRole("button", { name: "LCtrl" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Modifiers" })).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  expect(screen.queryByText("Modifiers:")).not.toBeInTheDocument();
  await user.click(
    screen.getByRole("button", { name: "Show keycodes by category" }),
  );
  await user.type(screen.getByPlaceholderText("Search keycodes..."), "Enter");
  await user.click(screen.getByRole("button", { name: "Show key layout" }));
  expect(
    screen.queryByPlaceholderText("Search keycodes..."),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "A", exact: true }),
  ).toBeInTheDocument();
});

it("shows the full-size layout and labeled controls only in a wide floating editor", async () => {
  const user = userEvent.setup();
  const originalMatchMedia = window.matchMedia;
  let wide = true;
  const listeners = new Set<() => void>();
  window.matchMedia = jest.fn((query: string) => {
    if (query !== "(min-width: 1024px)") return originalMatchMedia(query);
    return {
      ...originalMatchMedia(query),
      matches: wide,
      addEventListener: (_event, listener) =>
        listeners.add(listener as () => void),
      removeEventListener: (_event, listener) =>
        listeners.delete(listener as () => void),
    };
  });
  const onSelect = jest.fn();
  const keypress = BEHAVIORS.find(
    (behavior) => behavior.displayName === "Key Press",
  )!;
  try {
    render(
      <KeycodeSelector
        open
        presentation="floating"
        onClose={jest.fn()}
        onSelect={onSelect}
        currentBinding={{ behaviorId: keypress.id, param1: 0x70004, param2: 0 }}
        behaviors={new Map([[keypress.id, keypress]])}
        layers={[]}
      />,
    );

    expect(screen.getByRole("button", { name: "Insert" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Keypad Enter" })).toBeVisible();
    expect(
      screen.getByRole("button", { name: "LCtrl", exact: true }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Modifiers" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Search keycodes..." }),
    ).not.toBeInTheDocument();

    const search = screen.getByPlaceholderText("Search keycodes...");
    await user.type(search, "Enter");
    expect(
      screen.queryByRole("button", { name: "Insert" }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "By category" }));
    await user.click(screen.getByRole("button", { name: "Key layout" }));
    expect(search).toHaveValue("");
    expect(screen.getByRole("button", { name: "Keypad Enter" })).toBeVisible();

    act(() => {
      wide = false;
      listeners.forEach((listener) => listener());
    });
    expect(
      screen.queryByRole("button", { name: "Keypad Enter" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByPlaceholderText("Search keycodes..."),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Modifiers" })).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Show keycodes by category" }),
    ).toBeVisible();
    expect(onSelect).not.toHaveBeenCalled();
  } finally {
    window.matchMedia = originalMatchMedia;
  }
});

it("starts with the keyboard layout even after category mode was previously saved", () => {
  localStorage.setItem("keycodeSelectorViewModeV2", "category");
  render(<KeycodeValueSelector compact value={0x70004} onChange={jest.fn()} />);
  expect(
    screen.getByRole("button", { name: "Show keycodes by category" }),
  ).toBeInTheDocument();
  expect(
    screen.getByText(
      "For other keys, use the category button at the top right",
    ),
  ).toBeInTheDocument();
});

it("uses the JIS physical layout and JIS key labels in key-layout mode", () => {
  render(
    <KeycodeValueSelector
      compact
      value={0x70004}
      onChange={jest.fn()}
      keyboardLayout="JIS"
    />,
  );

  expect(
    screen.getByRole("button", { name: "Hankaku/Zenkaku" }),
  ).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Muhenkan" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Henkan" })).toBeInTheDocument();
  const enter = screen.getByRole("button", { name: "Enter" });
  expect(enter.parentElement).toHaveClass("h-16");
  expect(enter).toHaveAttribute("data-key-shape", "iso-enter");
  expect(screen.getByText('2"', { exact: true })).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Home" }),
  ).not.toBeInTheDocument();
});

it("shows kana on JIS keys without changing the selected HID usage", async () => {
  const user = userEvent.setup();
  const onChange = jest.fn();
  render(
    <KeycodeValueSelector
      compact
      value={0x70014}
      onChange={onChange}
      keyboardLayout="JIS_KANA"
    />,
  );
  expect(screen.getByRole("button", { name: "Enter" })).toHaveAttribute(
    "data-key-shape",
    "iso-enter",
  );
  await user.click(screen.getByRole("button", { name: "A ち" }));
  expect(onChange).toHaveBeenCalledWith(0x70004);
});

it("uses US for JP labels without changing the ANSI key layout", async () => {
  const user = userEvent.setup();
  render(
    <KeycodeValueSelector
      compact
      value={0x70004}
      onChange={jest.fn()}
      keyboardLayout="US_JP"
    />,
  );

  expect(screen.getByRole("button", { name: "Home" })).toBeInTheDocument();
  await user.click(
    screen.getByRole("button", { name: "Show keycodes by category" }),
  );
  await user.click(screen.getByRole("button", { name: "International" }));
  expect(screen.getByText("変換", { exact: true })).toBeInTheDocument();
});

it("shows selected modifiers with the purple toggle without listing their names", async () => {
  const user = userEvent.setup();
  const modifier = MODIFIER_FLAGS[0];
  render(
    <KeycodeValueSelector
      compact
      value={combineWithModifiers(0x70004, modifier.value)}
      onChange={jest.fn()}
    />,
  );
  const toggle = screen.getByRole("button", { name: "Modifiers", exact: true });
  expect(toggle).toHaveTextContent("Modifiers");
  expect(toggle).not.toHaveTextContent(modifier.label);
  expect(toggle).toHaveClass(
    "border-[var(--color-cyber)]",
    "text-[var(--color-cyber)]",
  );
  await user.click(toggle);
  expect(screen.getByRole("button", { name: modifier.label })).toHaveClass(
    "border-[var(--color-cyber)]",
  );
});

it("toggles search in keyboard-layout mode and returns to the keyboard when hidden", async () => {
  const user = userEvent.setup();
  render(<KeycodeValueSelector compact value={0x70004} onChange={jest.fn()} />);
  const toggle = screen.getByRole("button", { name: "Search keycodes..." });
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  await user.click(toggle);
  const input = screen.getByPlaceholderText("Search keycodes...");
  await user.type(input, "Enter");
  expect(
    screen.queryByRole("button", { name: "A", exact: true }),
  ).not.toBeInTheDocument();
  await user.click(toggle);
  expect(
    screen.queryByPlaceholderText("Search keycodes..."),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "A", exact: true }),
  ).toBeInTheDocument();
});

it("commits a complete numeric value with Enter instead of advancing while typing", async () => {
  const user = userEvent.setup();
  const onSelect = jest.fn();
  render(
    <KeycodeSelector
      open
      presentation="floating"
      onClose={jest.fn()}
      onSelect={onSelect}
      currentBinding={{ behaviorId: 1, param1: 0, param2: 0 }}
      behaviors={
        new Map([
          [
            1,
            {
              id: 1,
              displayName: "Custom",
              metadata: [
                {
                  param1: [{ name: "Value", range: { min: 0, max: 1000 } }],
                  param2: [],
                },
              ],
            },
          ],
        ])
      }
      layers={[]}
    />,
  );
  expect(screen.queryByText("Select Keymap")).not.toBeInTheDocument();
  const input = screen.getByRole("spinbutton");
  await user.clear(input);
  await user.type(input, "123");
  expect(onSelect).not.toHaveBeenCalled();
  await user.keyboard("{Enter}");
  expect(onSelect).toHaveBeenCalledWith({
    behaviorId: 1,
    param1: 123,
    param2: 0,
  });
  expect(
    screen.queryByRole("button", { name: "Apply and next" }),
  ).not.toBeInTheDocument();
});

it("waits for the second parameter before selecting a layer-tap binding", async () => {
  const user = userEvent.setup();
  const onSelect = jest.fn();
  const onClose = jest.fn();
  render(
    <KeycodeSelector
      open
      presentation="floating"
      onClose={onClose}
      onSelect={onSelect}
      currentBinding={{ behaviorId: 29, param1: 0, param2: 0x70004 }}
      behaviors={new Map(BEHAVIORS.map((behavior) => [behavior.id, behavior]))}
      layers={[
        { id: 0, name: "Base" },
        { id: 1, name: "Lower" },
      ]}
    />,
  );
  await user.click(
    within(screen.getByRole("dialog")).getByRole("button", { name: /Lower/ }),
  );
  expect(onSelect).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "B", exact: true }));
  expect(onSelect).toHaveBeenCalledWith({
    behaviorId: 29,
    param1: 1,
    param2: 0x70005,
  });
  expect(onClose).not.toHaveBeenCalled();
});

it("uses the keycode control row for parameters and collapses modal modifiers on mobile", () => {
  const keypress = BEHAVIORS.find(
    (behavior) => behavior.displayName === "Key Press",
  )!;
  render(
    <KeycodeSelector
      open
      onClose={jest.fn()}
      onSelect={jest.fn()}
      currentBinding={{ behaviorId: keypress.id, param1: 0x70004, param2: 0 }}
      behaviors={new Map([[keypress.id, keypress]])}
      layers={[]}
    />,
  );
  expect(screen.getByPlaceholderText("Search keycodes...")).toBeInTheDocument();
  expect(screen.getByText("Select Keymap")).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Modifiers", exact: true }),
  ).toHaveClass("tablet:hidden");
  expect(
    screen
      .getByRole("button", { name: "LCtrl", exact: true })
      .closest("[class~='tablet:flex']"),
  ).toHaveClass("hidden", "tablet:flex");
  expect(
    screen.getByRole("button", { name: /Key:/ }).parentElement?.parentElement,
  ).toHaveClass("h-7", "mb-2", "flex");
  expect(screen.getByText("Modifiers:")).toBeInTheDocument();
  expect(screen.getByTestId("active-param-description")).toHaveTextContent(
    "Key to press",
  );
  expect(screen.queryByText("param1 - Select Key")).not.toBeInTheDocument();
});

it("explains both layer-tap parameters and uses firmware parameter names", async () => {
  const user = userEvent.setup();
  const layerTap = BEHAVIORS.find(
    (behavior) => behavior.displayName === "Layer-Tap",
  )!;
  render(
    <KeycodeSelector
      open
      presentation="floating"
      onClose={jest.fn()}
      onSelect={jest.fn()}
      currentBinding={{ behaviorId: layerTap.id, param1: 0, param2: 0x70004 }}
      behaviors={new Map([[layerTap.id, layerTap]])}
      layers={[{ id: 0, name: "Base" }]}
    />,
  );
  expect(screen.getByRole("button", { name: /Layer:/ })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /Key:/ })).toBeInTheDocument();
  expect(screen.getByTestId("active-param-description")).toHaveTextContent(
    "Layer active while held",
  );
  expect(screen.queryByText("Key sent on tap")).not.toBeInTheDocument();
  expect(
    screen.queryByText("Layer on hold, key on tap"),
  ).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: /Key:/ }));
  expect(screen.getByTestId("active-param-description")).toHaveTextContent(
    "Key sent on tap",
  );
  expect(screen.queryByText("Layer active while held")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: /Key:/ })).toHaveClass(
    "border-[var(--color-electric)]",
  );
});

it("uses firmware parameter names and type guidance for an unknown behavior", () => {
  render(
    <KeycodeSelector
      open
      onClose={jest.fn()}
      onSelect={jest.fn()}
      currentBinding={{ behaviorId: 42, param1: 0, param2: 0 }}
      behaviors={
        new Map([
          [
            42,
            {
              id: 42,
              displayName: "Custom Layer",
              metadata: [
                { param1: [{ name: "Target", layerId: {} }], param2: [] },
              ],
            },
          ],
        ])
      }
      layers={[{ id: 0, name: "Base" }]}
    />,
  );
  expect(screen.getByRole("button", { name: /Target:/ })).toBeInTheDocument();
  expect(screen.getByTestId("active-param-description")).toHaveTextContent(
    "Select Layer",
  );
});

it("shows a caller-provided target identity in modal and floating presentations", () => {
  const { rerender } = render(
    <KeycodeSelector
      open
      targetLabel="Base · Key position 0: A"
      onClose={jest.fn()}
      onSelect={jest.fn()}
      currentBinding={{ behaviorId: 1, param1: 0, param2: 0 }}
      behaviors={
        new Map([[1, { id: 1, displayName: "Transparent", metadata: [] }]])
      }
      layers={[]}
    />,
  );
  expect(screen.getByTestId("binding-editor-target")).toHaveTextContent(
    "Base · Key position 0: A",
  );

  rerender(
    <KeycodeSelector
      open
      presentation="floating"
      targetLabel="Base · Key position 1: B"
      onClose={jest.fn()}
      onSelect={jest.fn()}
      currentBinding={{ behaviorId: 1, param1: 0, param2: 0 }}
      behaviors={
        new Map([[1, { id: 1, displayName: "Transparent", metadata: [] }]])
      }
      layers={[]}
    />,
  );
  expect(screen.getByTestId("binding-editor-target")).toHaveTextContent(
    "Base · Key position 1: B",
  );
});

it("keeps a caller-shared floating position while switching editors", () => {
  const sharedPosition = { left: 220, top: 170 };
  const onFloatingPositionChange = jest.fn();
  const renderSelectors = (active: "key" | "combo") => (
    <>
      <KeycodeSelector
        open={active === "key"}
        presentation="floating"
        targetLabel="Base · Key position 0: A"
        floatingPosition={sharedPosition}
        onFloatingPositionChange={onFloatingPositionChange}
        onClose={jest.fn()}
        onSelect={jest.fn()}
        currentBinding={{ behaviorId: 1, param1: 0, param2: 0 }}
        behaviors={new Map([[1, BEHAVIORS[0]]])}
        layers={[]}
      />
      <KeycodeSelector
        open={active === "combo"}
        presentation="floating"
        targetLabel="Combo Editor · Escape chord"
        floatingPosition={sharedPosition}
        onFloatingPositionChange={onFloatingPositionChange}
        onClose={jest.fn()}
        onSelect={jest.fn()}
        currentBinding={{ behaviorId: 1, param1: 0, param2: 0 }}
        behaviors={new Map([[1, BEHAVIORS[0]]])}
        layers={[]}
      />
    </>
  );
  const { rerender } = render(renderSelectors("key"));

  expect(screen.getByRole("dialog")).toHaveStyle({
    left: "220px",
    top: "170px",
  });
  expect(screen.getByTestId("binding-editor-target")).toHaveTextContent(
    "Base · Key position 0: A",
  );

  rerender(renderSelectors("combo"));

  expect(screen.getByRole("dialog")).toHaveStyle({
    left: "220px",
    top: "170px",
  });
  expect(screen.getByTestId("binding-editor-target")).toHaveTextContent(
    "Combo Editor · Escape chord",
  );
});

it("raises a selector opened from another modal above that modal", () => {
  render(
    <KeycodeSelector
      open
      modalLayer="nested"
      onClose={jest.fn()}
      onSelect={jest.fn()}
      currentBinding={{ behaviorId: 1, param1: 0, param2: 0 }}
      behaviors={
        new Map([[1, { id: 1, displayName: "Transparent", metadata: [] }]])
      }
      layers={[]}
    />,
  );

  expect(screen.getByRole("dialog")).toHaveClass("z-[10001]");
});

it("names modal apply and floating discard actions, and skips unchanged modal callbacks", async () => {
  const user = userEvent.setup();
  const onClose = jest.fn();
  const onSelect = jest.fn();
  const { rerender } = render(
    <KeycodeSelector
      open
      onClose={onClose}
      onSelect={onSelect}
      currentBinding={{ behaviorId: 1, param1: 0, param2: 0 }}
      behaviors={
        new Map([[1, { id: 1, displayName: "Transparent", metadata: [] }]])
      }
      layers={[]}
    />,
  );

  await user.click(
    screen.getByRole("button", { name: "Apply changes and close" }),
  );
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(onSelect).not.toHaveBeenCalled();

  rerender(
    <KeycodeSelector
      open
      presentation="floating"
      onClose={jest.fn()}
      onSelect={jest.fn()}
      currentBinding={{ behaviorId: 1, param1: 0, param2: 0 }}
      behaviors={
        new Map([[1, { id: 1, displayName: "Transparent", metadata: [] }]])
      }
      layers={[]}
    />,
  );
  expect(
    screen.getByRole("button", {
      name: "Close without applying unfinished edits",
    }),
  ).toBeInTheDocument();
});

it("applies a changed modal draft when its apply action closes the editor", async () => {
  localStorage.setItem("keycodeSelectorCloseOnSelect", "false");
  const user = userEvent.setup();
  const onSelect = jest.fn();
  const keypress = BEHAVIORS.find(
    (behavior) => behavior.displayName === "Key Press",
  )!;
  render(
    <KeycodeSelector
      open
      onClose={jest.fn()}
      onSelect={onSelect}
      currentBinding={{ behaviorId: keypress.id, param1: 0x70004, param2: 0 }}
      behaviors={new Map([[keypress.id, keypress]])}
      layers={[]}
    />,
  );

  await user.click(screen.getByRole("button", { name: "B", exact: true }));
  expect(onSelect).not.toHaveBeenCalled();
  await user.click(
    screen.getByRole("button", { name: "Apply changes and close" }),
  );
  expect(onSelect).toHaveBeenCalledWith({
    behaviorId: keypress.id,
    param1: 0x70005,
    param2: 0,
  });
});

it("opens macro editing from Runtime Macro parameter controls", async () => {
  const user = userEvent.setup();
  const onOpenMacroEditor = jest.fn();
  render(
    <KeycodeSelector
      open
      onClose={jest.fn()}
      onSelect={jest.fn()}
      currentBinding={{ behaviorId: 91, param1: 7, param2: 0 }}
      behaviors={
        new Map([[91, { id: 91, displayName: "Runtime Macro", metadata: [] }]])
      }
      layers={[]}
      onOpenMacroEditor={onOpenMacroEditor}
    />,
  );

  await user.click(screen.getByRole("button", { name: "New macro" }));
  await user.click(screen.getByRole("button", { name: "Edit macros" }));

  expect(onOpenMacroEditor).toHaveBeenNthCalledWith(1);
  expect(onOpenMacroEditor).toHaveBeenNthCalledWith(2, 7);
});

it("applies a saved macro shortcut as a Runtime Macro binding", async () => {
  const user = userEvent.setup();
  const onSelect = jest.fn();
  render(
    <KeycodeSelector
      open
      onClose={jest.fn()}
      onSelect={onSelect}
      currentBinding={{ behaviorId: 10, param1: 0x70004, param2: 0 }}
      behaviors={
        new Map([
          [10, { id: 10, displayName: "Key Press", metadata: [] }],
          [91, { id: 91, displayName: "Runtime Macro", metadata: [] }],
        ])
      }
      layers={[]}
      runtimeMacros={[{ slot: 4, name: "Email" }]}
    />,
  );

  await user.click(
    screen.getByRole("button", { name: "Key Press - Press a key" }),
  );
  await user.click(screen.getByRole("button", { name: "Macro" }));
  await user.click(screen.getByRole("button", { name: "Email Execute macro" }));

  expect(onSelect).not.toHaveBeenCalled();
  expect(
    screen.getByRole("button", { name: "Close on select" }),
  ).toHaveAttribute("aria-pressed", "false");
  expect(
    screen.getByRole("button", { name: "Close on select" }),
  ).toBeDisabled();
  expect(localStorage.getItem("keycodeSelectorCloseOnSelect")).toBe("true");
  await user.click(
    screen.getByRole("button", { name: "Apply changes and close" }),
  );
  expect(onSelect).toHaveBeenCalledWith({
    behaviorId: 91,
    param1: 4,
    param2: 0,
  });
});

it("switches a floating editor to a fixed mobile sheet without applying or resetting its target", () => {
  let mobile = false;
  const listeners = new Set<() => void>();
  const originalMatchMedia = window.matchMedia;
  window.matchMedia = jest.fn((query: string) => ({
    ...originalMatchMedia(query),
    matches: query === "(max-width: 639px)" && mobile,
    addEventListener: (_event: string, listener: () => void) =>
      listeners.add(listener),
    removeEventListener: (_event: string, listener: () => void) =>
      listeners.delete(listener),
  }));
  const onSelect = jest.fn();
  const onClose = jest.fn();
  try {
    render(
      <KeycodeSelector
        open
        presentation="floating"
        targetLabel="Base · Key position 2: C"
        floatingPosition={{ left: 220, top: 170 }}
        onFloatingPositionChange={jest.fn()}
        onClose={onClose}
        onSelect={onSelect}
        currentBinding={{ behaviorId: 1, param1: 0x70006, param2: 0 }}
        behaviors={new Map([[1, BEHAVIORS[0]]])}
        layers={[]}
      />,
    );
    expect(screen.getByRole("dialog")).toHaveStyle({
      left: "220px",
      top: "170px",
    });
    act(() => {
      mobile = true;
      listeners.forEach((notify) => notify());
    });
    expect(screen.getByRole("dialog")).toHaveAttribute(
      "data-presentation",
      "sheet",
    );
    expect(screen.getByRole("dialog").style.left).toBe("");
    expect(screen.getByTestId("binding-editor-target")).toHaveTextContent(
      "Base · Key position 2: C",
    );
    expect(onSelect).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    act(() => {
      mobile = false;
      listeners.forEach((notify) => notify());
    });
    expect(screen.getByRole("dialog")).toHaveAttribute(
      "data-presentation",
      "floating",
    );
    expect(screen.getByRole("dialog")).toHaveStyle({
      left: "220px",
      top: "170px",
    });
    expect(onSelect).not.toHaveBeenCalled();
  } finally {
    window.matchMedia = originalMatchMedia;
  }
});

it("uses named parameter choices above the tapdance actions and follows the standard selection setting", async () => {
  localStorage.setItem("keycodeSelectorCloseOnSelect", "false");
  const user = userEvent.setup();
  const onSelect = jest.fn();
  const onClose = jest.fn();
  render(
    <KeycodeSelector
      open
      onClose={onClose}
      onSelect={onSelect}
      currentBinding={{ behaviorId: 32, param1: 7, param2: 0 }}
      behaviors={
        new Map([
          [10, { id: 10, displayName: "Key Press", metadata: [] }],
          [32, { id: 32, displayName: "Runtime Tap Dance", metadata: [] }],
        ])
      }
      layers={[]}
    />,
  );
  const choice = screen.getByRole("button", {
    name: "Navigation",
    exact: true,
  });
  expect(
    screen.queryByRole("group", { name: "Single" }),
  ).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "New tapdance" })).toHaveClass(
    "border-dashed",
  );
  expect(screen.getByRole("button", { name: "Edit tapdance" })).not.toHaveClass(
    "border-dashed",
  );
  expect(screen.getByText("Parameters")).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "param1: Alphabet" }),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("combobox", { name: "Tapdance" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Use tapdance" }),
  ).not.toBeInTheDocument();
  await user.click(choice);
  expect(
    screen.getByRole("button", { name: "param1: Navigation" }),
  ).toBeInTheDocument();
  expect(screen.queryByRole("tabpanel")).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Edit tapdance" }));
  const editDialog = screen.getByRole("dialog", {
    name: "Edit tapdance · Navigation",
  });
  expect(
    within(editDialog).getByRole("group", { name: "Single" }),
  ).toBeInTheDocument();
  expect(
    within(editDialog).getByRole("button", { name: "D" }),
  ).toBeInTheDocument();
  await user.click(within(editDialog).getByRole("button", { name: "Close" }));
  expect(onSelect).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
  await user.click(
    screen.getByRole("button", { name: "Apply changes and close" }),
  );
  expect(onSelect).toHaveBeenCalledWith({
    behaviorId: 32,
    param1: 42,
    param2: 0,
  });
});

it("keeps a named tapdance draft open even when close-on-select was enabled", async () => {
  const user = userEvent.setup();
  const onSelect = jest.fn();
  const onClose = jest.fn();
  render(
    <KeycodeSelector
      open
      onClose={onClose}
      onSelect={onSelect}
      currentBinding={{ behaviorId: 32, param1: 7, param2: 0 }}
      behaviors={
        new Map([
          [32, { id: 32, displayName: "Runtime Tap Dance", metadata: [] }],
        ])
      }
      layers={[]}
    />,
  );
  await user.click(
    screen.getByRole("button", { name: "Navigation", exact: true }),
  );
  expect(onSelect).not.toHaveBeenCalled();
  expect(
    screen.getByRole("button", { name: "Close on select" }),
  ).toHaveAttribute("aria-pressed", "false");
  expect(
    screen.getByRole("button", { name: "Close on select" }),
  ).toBeDisabled();
  expect(localStorage.getItem("keycodeSelectorCloseOnSelect")).toBe("true");
  await user.click(
    screen.getByRole("button", { name: "Apply changes and close" }),
  );
  expect(onSelect).toHaveBeenCalledWith({
    behaviorId: 32,
    param1: 42,
    param2: 0,
  });
  expect(onClose).toHaveBeenCalled();
});

it("loads tapdance shortcuts before selecting its behavior and applies the chosen named entry", async () => {
  const user = userEvent.setup();
  const onSelect = jest.fn();
  const onClose = jest.fn();
  render(
    <KeycodeSelector
      open
      onClose={onClose}
      onSelect={onSelect}
      currentBinding={{ behaviorId: 10, param1: 0x70004, param2: 0 }}
      behaviors={
        new Map([
          [10, { id: 10, displayName: "Key Press", metadata: [] }],
          [32, { id: 32, displayName: "Runtime Tap Dance", metadata: [] }],
        ])
      }
      layers={[]}
    />,
  );
  expect(useRuntimeTapDance).toHaveBeenLastCalledWith(true);
  await user.click(
    screen.getByRole("button", { name: /Key Press.*Press a key/ }),
  );
  await user.click(
    screen.getByRole("button", { name: "Tapdance", exact: true }),
  );
  await user.click(screen.getByRole("button", { name: "Navigation Tapdance" }));
  expect(onSelect).not.toHaveBeenCalled();
  expect(
    screen.getByRole("button", { name: "Close on select" }),
  ).toHaveAttribute("aria-pressed", "false");
  expect(
    screen.getByRole("button", { name: "Close on select" }),
  ).toBeDisabled();
  expect(localStorage.getItem("keycodeSelectorCloseOnSelect")).toBe("true");
  await user.click(
    screen.getByRole("button", { name: "Apply changes and close" }),
  );
  expect(onSelect).toHaveBeenCalledWith({
    behaviorId: 32,
    param1: 42,
    param2: 0,
  });
  expect(onClose).toHaveBeenCalled();
});

it.each(["macro", "tapdance"] as const)(
  "creates a %s shortcut in RAM and selects its returned identifier without applying the binding",
  async (type) => {
    const user = userEvent.setup();
    const onSelect = jest.fn(),
      onClose = jest.fn();
    mockMacroRuntime.createMacro.mockResolvedValue(true);
    mockMacroRuntime.getMacroSlot.mockReturnValue(81);
    mockTapDanceRuntime.create.mockResolvedValue(81);
    render(
      <KeycodeSelector
        open
        onClose={onClose}
        onSelect={onSelect}
        behaviors={
          new Map([
            [91, { id: 91, displayName: "Runtime Macro", metadata: [] }],
            [32, { id: 32, displayName: "Runtime Tap Dance", metadata: [] }],
          ])
        }
        layers={[]}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Select behavior" }));
    await user.click(
      screen.getByRole("button", {
        name: type === "macro" ? "Macro" : "Tapdance",
        exact: true,
      }),
    );
    await user.click(
      screen.getByRole("button", {
        name: type === "macro" ? "New macro" : "New tapdance",
        exact: true,
      }),
    );
    expect(
      type === "macro"
        ? mockMacroRuntime.createMacro
        : mockTapDanceRuntime.create,
    ).toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    await user.click(
      screen.getByRole("button", { name: "Apply changes and close" }),
    );
    expect(onSelect).toHaveBeenCalledWith({
      behaviorId: type === "macro" ? 91 : 32,
      param1: 81,
      param2: 0,
    });
  },
);

it("keeps the draft unchanged when macro creation fails and allows retry", async () => {
  const user = userEvent.setup();
  const onSelect = jest.fn();
  mockMacroRuntime.createMacro
    .mockResolvedValueOnce(false)
    .mockResolvedValueOnce(true);
  mockMacroRuntime.getMacroSlot.mockReturnValue(19);
  render(
    <KeycodeSelector
      open
      onClose={jest.fn()}
      onSelect={onSelect}
      behaviors={
        new Map([[91, { id: 91, displayName: "Runtime Macro", metadata: [] }]])
      }
      layers={[]}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Select behavior" }));
  await user.click(screen.getByRole("button", { name: "Macro", exact: true }));
  await user.click(
    screen.getByRole("button", { name: "New macro", exact: true }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Could not create macro.",
  );
  expect(
    screen.getByRole("button", { name: "Select behavior" }),
  ).toBeInTheDocument();
  expect(onSelect).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Select behavior" }));
  await user.click(
    screen.getByRole("button", { name: "New macro", exact: true }),
  );
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  await user.click(
    screen.getByRole("button", { name: "Apply changes and close" }),
  );
  expect(onSelect).toHaveBeenCalledWith({
    behaviorId: 91,
    param1: 19,
    param2: 0,
  });
});

it("requires explicit Apply for floating macro choices and restores auto-selection for other behaviors", async () => {
  const user = userEvent.setup();
  const onSelect = jest.fn();
  render(
    <KeycodeSelector
      open
      presentation="floating"
      onClose={jest.fn()}
      onSelect={onSelect}
      currentBinding={{ behaviorId: 91, param1: 1, param2: 0 }}
      behaviors={
        new Map([
          [91, { id: 91, displayName: "Runtime Macro", metadata: [] }],
          [9, { id: 9, displayName: "None", metadata: [] }],
        ])
      }
      runtimeMacros={[
        { slot: 1, name: "One" },
        { slot: 2, name: "Two" },
      ]}
      layers={[]}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Two", exact: true }));
  expect(onSelect).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Apply to keyboard" }));
  expect(onSelect).toHaveBeenCalledWith({
    behaviorId: 91,
    param1: 2,
    param2: 0,
  });
  onSelect.mockClear();
  await user.click(screen.getByRole("button", { name: "None", exact: true }));
  expect(onSelect).toHaveBeenCalledWith({
    behaviorId: 9,
    param1: 0,
    param2: 0,
  });
});

it("uses the page runtime controllers for creation in descendant selectors", async () => {
  const user = userEvent.setup();
  const createMacro = jest.fn().mockResolvedValue(true);
  const createTapDance = jest.fn().mockResolvedValue(99);
  const shared = {
    macro: {
      ...mockMacroRuntime,
      createMacro,
      getMacroSlot: jest.fn(() => 87),
    },
    tapDance: { ...mockTapDanceRuntime, create: createTapDance },
  };
  const onSelect = jest.fn();
  render(
    <RuntimeBehaviorContext.Provider
      value={
        shared as unknown as NonNullable<
          React.ContextType<typeof RuntimeBehaviorContext>
        >
      }
    >
      <div>
        <KeycodeSelector
          open
          onClose={jest.fn()}
          onSelect={onSelect}
          behaviors={
            new Map([
              [91, { id: 91, displayName: "Runtime Macro", metadata: [] }],
              [32, { id: 32, displayName: "Runtime Tap Dance", metadata: [] }],
            ])
          }
          layers={[]}
        />
      </div>
    </RuntimeBehaviorContext.Provider>,
  );
  await user.click(screen.getByRole("button", { name: "Select behavior" }));
  await user.click(screen.getByRole("button", { name: "Macro", exact: true }));
  await user.click(
    screen.getByRole("button", { name: "New macro", exact: true }),
  );
  expect(createMacro).toHaveBeenCalledWith("Macro 1");
  expect(shared.macro.getMacroSlot).toHaveBeenCalledWith("Macro 1");
  expect(onSelect).not.toHaveBeenCalled();
  await user.click(
    screen.getByRole("button", { name: "Runtime Macro - Execute macro" }),
  );
  await user.click(
    screen.getByRole("button", { name: "Tapdance", exact: true }),
  );
  await user.click(
    screen.getByRole("button", { name: "New tapdance", exact: true }),
  );
  expect(createTapDance).toHaveBeenCalledWith("Tapdance 3");
  await user.click(
    screen.getByRole("button", { name: "Apply changes and close" }),
  );
  expect(onSelect).toHaveBeenCalledWith({
    behaviorId: 32,
    param1: 99,
    param2: 0,
  });
});
