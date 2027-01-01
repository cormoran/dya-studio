/**
 * Tests for PhysicalKey — focused on the changed-from-default affordances
 * (the hover reset-to-default button). Other states (modified, selected,
 * highlighted) are exercised indirectly through KeymapPage.
 */
import { act, render, screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HallLevels } from "../../hooks/useHallScan";
import { PhysicalKey } from "../PhysicalKey";

const attrs = { width: 100, height: 100, x: 0, y: 0, r: 0, rx: 0, ry: 0 };

function renderKey(overrides = {}) {
  const props = {
    attrs,
    keyPosition: 0,
    isModified: false,
    displayName: "A",
    isSelected: false,
    onClick: jest.fn(),
    onReset: jest.fn(),
    ...overrides,
  };
  return { props, ...render(<PhysicalKey {...props} />) };
}

describe("PhysicalKey — changed from default", () => {
  it("reveals a reset-to-default button on hover and calls onResetToDefault", () => {
    const onResetToDefault = jest.fn();
    renderKey({
      isChangedFromDefault: true,
      defaultDisplayName: "B",
      onResetToDefault,
    });

    // Hidden until hovered.
    expect(screen.queryByTitle("Reset to default")).not.toBeInTheDocument();

    // mouseenter doesn't bubble, so fire it on the key container itself.
    const keyEl = screen.getByText("A").closest("div")!;
    fireEvent.mouseEnter(keyEl);

    const resetBtn = screen.getByTitle("Reset to default");
    fireEvent.click(resetBtn);
    expect(onResetToDefault).toHaveBeenCalledTimes(1);
  });

  it("does not show the reset-to-default button when the key is modified", () => {
    renderKey({
      isModified: true,
      isChangedFromDefault: false,
      onResetToDefault: jest.fn(),
    });

    const keyEl = screen.getByText("A").closest("div")!;
    fireEvent.mouseEnter(keyEl);

    // The modified state shows the reset-to-original button instead.
    expect(screen.queryByTitle("Reset to default")).not.toBeInTheDocument();
    expect(screen.getByTitle("Reset to original")).toBeInTheDocument();
  });
});

describe("PhysicalKey — accessible interaction", () => {
  it("exposes the key position and binding as a native button name", () => {
    renderKey({ keyPosition: 12, longDisplayName: "Keyboard A" });

    const key = screen.getByRole("button", {
      name: "Key position 12: Keyboard A",
    });
    expect(key).toHaveAttribute("data-key-position", "12");
    expect(key).toHaveAttribute("data-binding-label", "Keyboard A");
  });

  it("can be activated from the keyboard", async () => {
    const user = userEvent.setup();
    const onClick = jest.fn();
    renderKey({ onClick });

    const key = screen.getByRole("button", { name: "Key position 0: A" });
    act(() => key.focus());
    await user.keyboard("{Enter}");

    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("keeps the reset action as a separately named button", () => {
    renderKey({ isModified: true });

    fireEvent.mouseEnter(
      screen.getByRole("button", { name: "Key position 0: A" }).parentElement!,
    );

    expect(
      screen.getByRole("button", {
        name: "Reset key position 0 to original",
      }),
    ).toBeInTheDocument();
  });
});

describe("PhysicalKey — combo badges", () => {
  it("renders each combo's assigned number rather than the number of combos", () => {
    renderKey({
      combos: [
        {
          index: 4,
          name: "Three-key combo",
          label: "Escape",
          showBadge: true,
          badgeNumber: 3,
        },
      ],
    });

    expect(screen.getByText("3")).toBeInTheDocument();
    expect(screen.queryByText("1")).not.toBeInTheDocument();
  });
});

describe("PhysicalKey — label fitting", () => {
  afterEach(() => jest.restoreAllMocks());

  function mockLabelGeometry(availableWidth: number, widthAt12px: number) {
    jest
      .spyOn(HTMLElement.prototype, "clientWidth", "get")
      .mockReturnValue(availableWidth);
    jest
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        const size = Number.parseFloat(
          this.parentElement?.style.fontSize || "12",
        );
        return { width: (widthAt12px * size) / 12 } as DOMRect;
      });
  }

  it("shrinks a narrow key label using its rendered width", () => {
    mockLabelGeometry(18, 30);
    renderKey({ attrs: { ...attrs, width: 50 }, displayName: "Vol+" });
    const content = screen.getByText("Vol+");
    expect(content.parentElement).toHaveStyle({ fontSize: "7.2px" });
    expect(content).toHaveStyle({ whiteSpace: "nowrap" });
  });

  it("keeps a label that already fits at its usual size", () => {
    mockLabelGeometry(44, 30);
    renderKey({ displayName: "Enter" });
    expect(screen.getByText("Enter").parentElement).toHaveStyle({
      fontSize: "12px",
    });
  });

  it.each([
    [74, 6],
    [75, 6.5],
    [100, 6.5],
  ])(
    "uses height %s/100U to select the %spx minimum and refits on changes",
    (height, minimum) => {
      mockLabelGeometry(18, 120);
      const { props, rerender } = renderKey({
        attrs: { ...attrs, height },
        displayName: "Very long binding",
      });
      const content = screen.getByText("Very long binding");
      expect(content.parentElement).toHaveStyle({ fontSize: `${minimum}px` });
      expect(content).toHaveStyle({
        display: "inline",
        whiteSpace: "normal",
        width: "100%",
      });

      rerender(<PhysicalKey {...props} attrs={{ ...attrs, height: 50 }} />);
      expect(content.parentElement).toHaveStyle({ fontSize: "6px" });

      mockLabelGeometry(44, 12);
      rerender(<PhysicalKey {...props} displayName="A" />);
      expect(screen.getByText("A").parentElement).toHaveStyle({
        fontSize: "12px",
      });
      expect(screen.getByText("A")).toHaveStyle({ whiteSpace: "nowrap" });
    },
  );
});

it("fills from the bottom and switches colors at both magnetic thresholds, including an earlier extra", () => {
  const levels = new HallLevels();
  renderKey({
    hall: {
      levels,
      id: 42,
      value: { primary: 70, extra: { threshold: 20 } },
      extraName: "Shift",
      edit: jest.fn(),
    },
  });
  const button = screen.getByRole("button", { name: "Key position 0: A" });
  function sample(n: number) {
    act(() =>
      levels.update(
        41,
        Uint8Array.of(0, n),
        Uint8Array.of(n >= 70 ? 12 : n >= 20 ? 8 : 0),
      ),
    );
    return button.style.backgroundImage;
  }
  expect(sample(19)).toMatch(/to top.*56, *189, *248.*19%/);
  expect(sample(20)).toMatch(/16, *185, *129.*20%/);
  expect(sample(70)).toMatch(/249, *115, *22.*70%/);
  expect(sample(100)).toContain("100%");
  expect(sample(0)).toBe("");
});

describe("Key preview touch details", () => {
  function touch(button: Element, type: string) {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.assign(event, { pointerType: "touch" });
    fireEvent(button, event);
  }
  function tap(button: Element) {
    touch(button, "pointerdown");
    touch(button, "pointerup");
    fireEvent.click(button);
  }
  it("lists the earlier extra trigger first and routes each touch action once", async () => {
    const edit = jest.fn();
    const { props } = renderKey({
      bindingDescription: "raw parameters",
      hall: {
        levels: new HallLevels(),
        id: 1,
        value: { primary: 70, extra: { threshold: 20 } },
        extraName: "Shift",
        edit,
      },
    });
    const key = screen.getByRole("button", { name: "Key position 0: A" });
    tap(key);
    expect(props.onClick).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
    function hold() {
      jest.useFakeTimers();
      touch(key, "pointerdown");
      act(() => jest.advanceTimersByTime(550));
      touch(key, "pointerup");
      fireEvent.click(key);
      jest.useRealTimers();
    }
    props.onClick.mockClear();
    hold();
    expect(props.onClick).not.toHaveBeenCalled();
    const details = await screen.findByRole("dialog");
    expect(details).toHaveTextContent(
      /Extra triggerShift20%Primary triggerA70%/,
    );
    expect(details).not.toHaveTextContent("raw parameters");
    fireEvent.click(screen.getByText("Edit triggers"));
    expect(edit).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
    hold();
    fireEvent.click(screen.getByText("Edit binding"));
    expect(props.onClick).toHaveBeenCalledTimes(1);
    fireEvent.click(key);
    expect(props.onClick).toHaveBeenCalledTimes(2);
  });
  it("preserves short taps on regular keys and cancels holds during scrolling", () => {
    jest.useFakeTimers();
    try {
      const { props } = renderKey();
      const key = screen.getByRole("button", { name: "Key position 0: A" });
      tap(key);
      expect(props.onClick).toHaveBeenCalledTimes(1);
      touch(key, "pointerdown");
      touch(key, "pointercancel");
      act(() => jest.advanceTimersByTime(550));
      expect(screen.queryByRole("dialog")).toBeNull();
      touch(key, "pointerdown");
      act(() => jest.advanceTimersByTime(550));
      touch(key, "pointerup");
      fireEvent.click(key);
      expect(screen.getByRole("dialog")).toHaveTextContent("Edit binding");
      expect(props.onClick).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });
});

it.each([true, false])(
  "keeps Tap Dance and combo labels separate from the extra trigger (compact=%s)",
  (compact) => {
    const { container } = renderKey({
      displayName: "TD 2",
      combos: [{ index: 0, showBadge: true, badgeNumber: 3, label: "Esc" }],
      hall: {
        levels: new HallLevels(),
        id: 1,
        value: { primary: 25, extra: { threshold: 75 } },
        extraName: "LShift",
        slot: { left: 1, width: 50, compact, top: false },
      },
    });
    expect(screen.getByText("TD 2")).toBeVisible();
    expect(screen.getByText("3")).toBeVisible();
    const extra = container.querySelector("[data-hall-extra]")!;
    expect(extra.querySelector("svg")).toBeInTheDocument();
    expect(extra.textContent).toBe(compact ? "" : "LShift");
  },
);
