import { TabActiveContext } from "../../contexts/TabActiveContext";
/**
 * Tests for TrackballPage component
 */
import { render, screen, act, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { LanguageContext } from "../../contexts/language";
import { TrackballPage } from "../TrackballPage";
import { useRuntimeInputProcessor } from "../../hooks/useRuntimeInputProcessor";
import { translate, type Language } from "../../i18n/translations";

// Mock the useRuntimeInputProcessor hook
jest.mock("../../hooks/useRuntimeInputProcessor");

const mockUseRuntimeInputProcessor =
  useRuntimeInputProcessor as jest.MockedFunction<
    typeof useRuntimeInputProcessor
  >;

// Helper to create default mock processor
const createMockProcessor = (overrides = {}) => ({
  id: 0,
  name: "trackpad",
  scaleMultiplier: 1,
  scaleDivisor: 1,
  rotationDegrees: 0,
  tempLayerEnabled: false,
  tempLayerLayer: 0,
  tempLayerActivationDelayMs: 100,
  tempLayerDeactivationDelayMs: 500,
  activeLayers: 0,
  axisSnapMode: 0,
  axisSnapThreshold: 50,
  axisSnapTimeoutMs: 200,
  xInvert: false,
  yInvert: false,
  xyToScrollEnabled: false,
  xySwapEnabled: false,
  ...overrides,
});

// Helper to create default runtime input processor hook return value
const createMockHookReturn = (overrides = {}) => ({
  processors: [],
  layers: [],
  isLoading: false,
  error: null,
  loadProcessors: jest.fn(),
  loadLayers: jest.fn(),
  setInertia: jest.fn(),
  setInertiaNotifications: jest.fn().mockResolvedValue(undefined),
  setScaling: jest.fn(),
  setRotation: jest.fn(),
  setTempLayerEnabled: jest.fn(),
  setTempLayerLayer: jest.fn(),
  setTempLayerActivationDelay: jest.fn(),
  setTempLayerDeactivationDelay: jest.fn(),
  setActiveLayers: jest.fn(),
  setAxisSnapMode: jest.fn(),
  setAxisSnapThreshold: jest.fn(),
  setAxisSnapTimeout: jest.fn(),
  setXInvert: jest.fn(),
  setYInvert: jest.fn(),
  setXyToScrollEnabled: jest.fn(),
  setXySwapEnabled: jest.fn(),
  ...overrides,
});

function rotationToggle() {
  const card = screen
    .getByRole("heading", { name: "Sensor Rotation" })
    .closest(".glass-card");
  expect(card).not.toBeNull();
  return within(card as HTMLElement).getByRole("switch");
}

describe("TrackballPage", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it("automatically subscribes only while active and does not resubscribe when the writer identity changes", async () => {
    const processor = createMockProcessor({
      inertia: {
        inertiaEnabled: false,
        inertiaWindowMs: 200,
        inertiaIntervalMs: 20,
        inertiaThreshold: 10,
        inertiaDecayPercent: 8,
        inertiaNormalMaxOutput: 0,
        inertiaFastThreshold: 0,
        inertiaFastOutputPercent: 200,
      },
    });
    const writer = jest.fn().mockResolvedValue(undefined);
    mockUseRuntimeInputProcessor.mockReturnValue(
      createMockHookReturn({
        processors: [processor],
        isAvailable: true,
        setInertiaNotifications: writer,
      }),
    );
    const { rerender } = render(
      <TabActiveContext.Provider value={true}>
        <TrackballPage />
      </TabActiveContext.Provider>,
    );
    await act(async () => {});
    expect(writer).toHaveBeenCalledTimes(1);
    expect(writer).toHaveBeenLastCalledWith(0, true);
    const nextWriter = jest.fn().mockResolvedValue(undefined);
    mockUseRuntimeInputProcessor.mockReturnValue(
      createMockHookReturn({
        processors: [processor],
        isAvailable: true,
        setInertiaNotifications: nextWriter,
      }),
    );
    rerender(
      <TabActiveContext.Provider value={true}>
        <TrackballPage />
      </TabActiveContext.Provider>,
    );
    await act(async () => {});
    expect(nextWriter).not.toHaveBeenCalled();
    rerender(
      <TabActiveContext.Provider value={false}>
        <TrackballPage />
      </TabActiveContext.Provider>,
    );
    await act(async () => {});
    expect(nextWriter).toHaveBeenCalledTimes(1);
    expect(nextWriter).toHaveBeenLastCalledWith(0, false);
  });

  it("should render trackball settings header", () => {
    mockUseRuntimeInputProcessor.mockReturnValue(createMockHookReturn());

    render(<TrackballPage />);

    expect(screen.getByText("Trackball Settings")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Adjust sensitivity and behavior via runtime input processor",
      ),
    ).toBeInTheDocument();
  });

  it("should show loading state when initially loading", () => {
    mockUseRuntimeInputProcessor.mockReturnValue(
      createMockHookReturn({ isLoading: true }),
    );

    render(<TrackballPage />);

    expect(
      screen.getByText("Loading trackball settings..."),
    ).toBeInTheDocument();
  });

  it("should display error message", () => {
    const errorMessage = "Failed to connect to device";
    mockUseRuntimeInputProcessor.mockReturnValue(
      createMockHookReturn({ error: errorMessage }),
    );

    render(<TrackballPage />);

    expect(screen.getByText(errorMessage)).toBeInTheDocument();
  });

  it("should show no processor message when no processors found", () => {
    mockUseRuntimeInputProcessor.mockReturnValue(createMockHookReturn());

    render(<TrackballPage />);

    expect(
      screen.getByText(/No runtime input processor found/),
    ).toBeInTheDocument();
  });

  it("should display processor information when loaded", () => {
    mockUseRuntimeInputProcessor.mockReturnValue(
      createMockHookReturn({
        processors: [createMockProcessor()],
      }),
    );

    render(<TrackballPage />);

    // Check for "Active on Layers" section instead
    expect(screen.getByText("Active on Layers")).toBeInTheDocument();
    expect(screen.getByText("Scaling")).toBeInTheDocument();
  });

  it.each(["en", "ja"] as const)(
    "gives each processor switch a localized name and processor context in %s",
    (language: Language) => {
      mockUseRuntimeInputProcessor.mockReturnValue(
        createMockHookReturn({
          processors: [
            createMockProcessor({
              name: "trackpad",
              activeLayers: 1,
              rotationDegrees: 90,
              tempLayerEnabled: true,
              axisSnapMode: 1,
              xInvert: true,
              xyToScrollEnabled: true,
            }),
          ],
        }),
      );

      const { unmount } = render(
        <LanguageContext.Provider
          value={{
            language,
            setLanguage: jest.fn(),
            toggleLanguage: jest.fn(),
            t: (key, params) => translate(language, key, params),
          }}
        >
          <TrackballPage />
        </LanguageContext.Provider>,
      );

      const settings = [
        ["Active on Layers", true],
        ["Sensor Rotation", true],
        ["Temporary Layer", true],
        ["Axis Snapping", true],
        ["Invert X Axis", true],
        ["Invert Y Axis", false],
        ["XY-to-Scroll", true],
        ["XY-Swap", false],
      ] as const;
      for (const [setting, checked] of settings) {
        const name = translate(
          language,
          "{{setting}} ({{processor}}: {{name}})",
          {
            setting: translate(language, setting),
            processor: translate(language, "Processor"),
            name: "trackpad",
          },
        );
        const control = screen.getByRole("switch", { name });
        expect(control).toHaveAccessibleName(name);
        expect(control).toHaveAttribute("aria-checked", String(checked));
      }

      unmount();
    },
  );

  it("selects a linked processor on arrival and respects later manual selection", async () => {
    const user = userEvent.setup();
    const target = { id: 7, name: "scroll" };
    mockUseRuntimeInputProcessor.mockReturnValue(createMockHookReturn());
    const { rerender } = render(<TrackballPage processorTarget={target} />);
    mockUseRuntimeInputProcessor.mockReturnValue(
      createMockHookReturn({
        processors: [
          createMockProcessor({ id: 2, name: "mouse" }),
          createMockProcessor(target),
        ],
      }),
    );
    rerender(<TrackballPage processorTarget={target} />);
    const trigger = screen.getByRole("button", {
      name: "Select processor or PMW3610 driver",
    });
    expect(trigger).toHaveTextContent("scroll");
    await user.click(trigger);
    await user.click(screen.getByRole("menuitem", { name: "mouse" }));
    expect(trigger).toHaveTextContent("mouse");
    rerender(<TrackballPage processorTarget={{ ...target }} />);
    expect(trigger).toHaveTextContent("scroll");
  });

  it("switches processors from the mobile selector", async () => {
    const user = userEvent.setup();
    mockUseRuntimeInputProcessor.mockReturnValue(
      createMockHookReturn({
        processors: [
          createMockProcessor({ id: 0, name: "trackpad" }),
          createMockProcessor({ id: 1, name: "trackball" }),
        ],
      }),
    );

    render(<TrackballPage />);

    const trigger = screen.getByRole("button", {
      name: "Select processor or PMW3610 driver",
    });
    expect(trigger).toHaveTextContent("trackpad");

    await user.click(trigger);
    await user.click(screen.getByRole("menuitem", { name: "trackball" }));

    expect(trigger).toHaveTextContent("Processor");
    expect(trigger).toHaveTextContent("trackball");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("should display current speed settings", () => {
    mockUseRuntimeInputProcessor.mockReturnValue(
      createMockHookReturn({
        processors: [
          createMockProcessor({
            scaleMultiplier: 2,
            scaleDivisor: 1,
          }),
        ],
      }),
    );

    render(<TrackballPage />);

    expect(screen.getByText("Scaling")).toBeInTheDocument();
    // Check for the displayed scaling value
    expect(screen.getByText("2.00x")).toBeInTheDocument();
  });

  it("should display rotation settings", () => {
    mockUseRuntimeInputProcessor.mockReturnValue(
      createMockHookReturn({
        processors: [
          createMockProcessor({
            rotationDegrees: 90,
          }),
        ],
      }),
    );

    render(<TrackballPage />);

    expect(screen.getByText("Sensor Rotation")).toBeInTheDocument();
    expect(rotationToggle()).toBeChecked();
    expect(screen.getByRole("slider", { name: "Sensor Rotation" })).toHaveValue(
      "90",
    );
  });

  it("should call setScaling when scaling step button is clicked", async () => {
    jest.useFakeTimers();
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    const mockSetScaling = jest.fn();

    mockUseRuntimeInputProcessor.mockReturnValue(
      createMockHookReturn({
        processors: [createMockProcessor()],
        setScaling: mockSetScaling,
      }),
    );

    render(<TrackballPage />);

    await user.click(screen.getByLabelText("Increase scaling"));

    // Fast-forward time to trigger debounced auto-save (1500ms)
    await act(async () => {
      jest.advanceTimersByTime(1500);
    });

    expect(mockSetScaling).toHaveBeenCalledWith(0, 21, 20);
  });

  it("should increase scaling from decimal step values", async () => {
    jest.useFakeTimers();
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    const mockSetScaling = jest.fn();

    mockUseRuntimeInputProcessor.mockReturnValue(
      createMockHookReturn({
        processors: [
          createMockProcessor({
            scaleMultiplier: 23,
            scaleDivisor: 20,
          }),
        ],
        setScaling: mockSetScaling,
      }),
    );

    render(<TrackballPage />);

    await user.click(screen.getByLabelText("Increase scaling"));

    await act(async () => {
      jest.advanceTimersByTime(1500);
    });

    expect(mockSetScaling).toHaveBeenCalledWith(0, 6, 5);
  });

  it("should call setRotation when rotation is toggled off", async () => {
    jest.useFakeTimers();
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    const mockSetRotation = jest.fn();

    // Start with rotation enabled at 90 degrees
    mockUseRuntimeInputProcessor.mockReturnValue(
      createMockHookReturn({
        processors: [
          createMockProcessor({
            rotationDegrees: 90,
          }),
        ],
        setRotation: mockSetRotation,
      }),
    );

    render(<TrackballPage />);

    const toggle = rotationToggle();
    expect(toggle).toBeChecked();
    await user.click(toggle);
    expect(toggle).not.toBeChecked();
    expect(
      screen.queryByRole("slider", { name: "Sensor Rotation" }),
    ).not.toBeInTheDocument();
    expect(mockSetRotation).not.toHaveBeenCalled();

    // Fast-forward time to trigger debounced auto-save (1500ms)
    await act(async () => {
      jest.advanceTimersByTime(1500);
    });

    // Disabling rotation should set it to 0
    expect(mockSetRotation).toHaveBeenCalledWith(0, 0);
  });

  it("should call setRotation when rotation step button is clicked", async () => {
    jest.useFakeTimers();
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    const mockSetRotation = jest.fn();

    mockUseRuntimeInputProcessor.mockReturnValue(
      createMockHookReturn({
        processors: [
          createMockProcessor({
            rotationDegrees: 90,
          }),
        ],
        setRotation: mockSetRotation,
      }),
    );

    render(<TrackballPage />);

    await user.click(screen.getByLabelText("Increase rotation"));

    await act(async () => {
      jest.advanceTimersByTime(1500);
    });

    expect(mockSetRotation).toHaveBeenCalledWith(0, 91);
  });

  it("should display current configuration details", () => {
    mockUseRuntimeInputProcessor.mockReturnValue(
      createMockHookReturn({
        processors: [
          createMockProcessor({
            scaleMultiplier: 3,
            scaleDivisor: 2,
            rotationDegrees: 180,
          }),
        ],
      }),
    );

    render(<TrackballPage />);

    // Test that the scaling section shows the calculated value
    expect(screen.getByText("Scaling")).toBeInTheDocument();
    // The final scaling value should be displayed (3/2 = 1.50x)
    expect(screen.getByText("1.50x")).toBeInTheDocument();
  });
});
