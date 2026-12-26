import { act, render, screen, within } from "@testing-library/react";
import { PhysicalLayoutModule } from "../PhysicalLayoutModule";
import { rotaryEncoderPresentation } from "../../hooks/usePhysicalLayoutModules";
import userEvent from "@testing-library/user-event";
import { SensorRotationConfig } from "../SensorRotationConfig";
import {
  useRuntimeSensorRotate,
  type UseRuntimeSensorRotateReturn,
} from "../../hooks/useRuntimeSensorRotate";
import type { BehaviorDefinition } from "../../hooks/useKeymap";

// Mock the hooks
jest.mock("../../hooks/useRuntimeSensorRotate");

const mockUseRuntimeSensorRotate =
  useRuntimeSensorRotate as jest.MockedFunction<typeof useRuntimeSensorRotate>;

// Helper to create mock return value
const createMockReturn = (
  overrides: Partial<UseRuntimeSensorRotateReturn>,
): UseRuntimeSensorRotateReturn => ({
  isAvailable: false,
  isLoading: false,
  sensors: [],
  error: null,
  loadSensors: jest.fn(),
  getAllLayerBindings: jest.fn(),
  setLayerCwBindings: jest.fn(),
  setLayerCcwBindings: jest.fn(),
  ...overrides,
});

describe("SensorRotationConfig", () => {
  const mockBehaviors = new Map<number, BehaviorDefinition>([
    [
      1,
      {
        id: 1,
        displayName: "Key Press",
        metadata: [],
      },
    ],
  ]);

  const mockLayers = [
    { id: 0, name: "Default" },
    { id: 1, name: "Lower" },
  ];

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  async function setupSensors(sensorCount = 1, children?: React.ReactNode) {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    // Different directional bindings catch accidental copying of CW into CCW.
    const cwBinding = {
      behaviorId: 1,
      param1: 0x70004,
      param2: 0,
      tapMs: 5,
    };
    const ccwBinding = {
      behaviorId: 1,
      param1: 0x70005,
      param2: 0,
      tapMs: 5,
    };
    const setLayerCwBindings = jest.fn().mockResolvedValue(true);
    const setLayerCcwBindings = jest.fn().mockResolvedValue(true);
    const getAllLayerBindings = jest
      .fn()
      .mockResolvedValue([{ layer: 0, cwBinding, ccwBinding }]);
    mockUseRuntimeSensorRotate.mockReturnValue(
      createMockReturn({
        isAvailable: true,
        sensors: Array.from({ length: sensorCount }, (_, index) => ({
          index,
          name: `Encoder ${index + 1}`,
        })),
        getAllLayerBindings,
        setLayerCwBindings,
        setLayerCcwBindings,
      }),
    );
    render(
      <SensorRotationConfig
        selectedLayerId={0}
        behaviors={mockBehaviors}
        layers={mockLayers}
      >
        {children}
      </SensorRotationConfig>,
    );
    // Wait for rendered data, not merely for the read RPC to start.
    const inputs = await screen.findAllByDisplayValue("5");
    expect(inputs).toHaveLength(sensorCount);
    return {
      user,
      inputs,
      cwBinding,
      ccwBinding,
      setLayerCwBindings,
      setLayerCcwBindings,
    };
  }

  async function advanceTime(ms: number) {
    await act(async () => {
      await jest.advanceTimersByTimeAsync(ms);
    });
  }

  test("keeps both brightness directions distinct in visible and accessible names", async () => {
    const setLayerCwBindings = jest.fn();
    const setLayerCcwBindings = jest.fn();
    mockUseRuntimeSensorRotate.mockReturnValue(
      createMockReturn({
        isAvailable: true,
        sensors: [{ index: 1, name: "Right Encoder" }],
        getAllLayerBindings: jest.fn().mockResolvedValue([
          {
            layer: 0,
            cwBinding: { behaviorId: 1, param1: 0xc006f, param2: 0, tapMs: 5 },
            ccwBinding: { behaviorId: 1, param1: 0xc0070, param2: 0, tapMs: 5 },
          },
        ]),
        setLayerCwBindings,
        setLayerCcwBindings,
      }),
    );
    render(
      <SensorRotationConfig
        selectedLayerId={0}
        behaviors={mockBehaviors}
        layers={mockLayers}
        keyboardLayout="JIS"
      />,
    );
    const up = await screen.findByRole("button", {
      name: "Right Encoder · Sensor 1 · Layer 0: Default · Clockwise: ☀+",
    });
    const down = screen.getByRole("button", {
      name: "Right Encoder · Sensor 1 · Layer 0: Default · Counter-clockwise: ☀-",
    });
    expect(up).toHaveTextContent("☀+");
    expect(down).toHaveTextContent("☀-");
    expect(screen.queryByText("F20")).not.toBeInTheDocument();
    expect(screen.queryByText("F21")).not.toBeInTheDocument();
    expect(setLayerCwBindings).not.toHaveBeenCalled();
    expect(setLayerCcwBindings).not.toHaveBeenCalled();
  });

  test.each([true, false])(
    "explains missing geometry with layout availability %s",
    async (isAvailable) => {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      mockUseRuntimeSensorRotate.mockReturnValue(
        createMockReturn({
          isAvailable: true,
          sensors: [{ index: 2, name: "Encoder" }],
          getAllLayerBindings: jest.fn().mockResolvedValue([]),
        }),
      );
      render(
        <SensorRotationConfig
          selectedLayerId={0}
          behaviors={mockBehaviors}
          layers={mockLayers}
          physicalLayout={{
            isAvailable,
            modules: [],
            isLoading: false,
            error: null,
            loadModules: jest.fn(),
          }}
        />,
      );
      await user.click(screen.getByRole("button", { name: "Physical layout" }));
      expect(await screen.findByRole("tooltip")).toHaveTextContent(
        isAvailable
          ? "No matching encoder in the physical layout."
          : "Physical layout module unavailable.",
      );
    },
  );

  test("shows the encoder name and the full directional binding tooltip", async () => {
    const [module] = rotaryEncoderPresentation(
      { enabled: true, attrs: { size: 150, x: 0, y: 0 } },
      1,
    );
    const { user } = await setupSensors(
      2,
      <div data-testid="preview">
        <PhysicalLayoutModule layer={mockLayers[0]} module={module} />
      </div>,
    );
    const preview = within(screen.getByTestId("preview"));
    expect(await preview.findByText("Encoder 2")).toBeVisible();
    const cw = preview.getByRole("button", { name: /Clockwise: A/ });
    expect(cw).not.toHaveAttribute("title");
    await user.hover(cw);
    await advanceTime(250);
    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      "Encoder 2 · Clockwise: A",
    );
  });

  test.each([1, 0.5])(
    "opens the matching preview direction at scale %s",
    async (scale) => {
      const [module] = rotaryEncoderPresentation(
        { enabled: true, attrs: { size: 150, x: 0, y: 0 } },
        1,
      );
      const { user, setLayerCwBindings, setLayerCcwBindings } =
        await setupSensors(
          2,
          <div data-testid="preview">
            <PhysicalLayoutModule
              layer={mockLayers[0]}
              module={module}
              scale={scale}
            />
          </div>,
        );
      const preview = screen.getByTestId("preview");
      if (scale < 1) {
        const trigger = within(preview).getByRole("button", {
          name: "Rotary Encoder 2",
        });
        await within(trigger).findByText("Encoder 2");
        expect(trigger).toHaveTextContent(/^Encoder 2$/);
        expect(trigger.querySelectorAll("svg")).toHaveLength(2);
        await user.click(trigger);
      }
      const controls = within(
        scale < 1 ? await screen.findByRole("dialog") : preview,
      );
      expect(
        await controls.findByRole("button", {
          name: /Sensor 1 .*Clockwise: A/,
        }),
      ).toBeInTheDocument();
      await user.click(
        controls.getByRole("button", {
          name: /Sensor 1 .*Counter-clockwise: B/,
        }),
      );
      expect(
        await screen.findByText(
          "Encoder 2 · Sensor 1 · Layer 0: Default · Counter-clockwise",
        ),
      ).toBeInTheDocument();
      expect(setLayerCwBindings).not.toHaveBeenCalled();
      expect(setLayerCcwBindings).not.toHaveBeenCalled();
    },
  );

  describe("Tap Time Debouncing", () => {
    test("names each sensor group, direction binding, and tap-time input", async () => {
      await setupSensors(2);
      await screen.findByRole("button", {
        name: "Encoder 1 · Sensor 0 · Layer 0: Default · Clockwise: A",
      });

      const firstSensor = screen.getByRole("group", {
        name: "Encoder 1 · Sensor 0 · Layer 0: Default",
      });
      expect(
        screen.getByRole("group", {
          name: "Encoder 2 · Sensor 1 · Layer 0: Default",
        }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("button", {
          name: "Encoder 1 · Sensor 0 · Layer 0: Default · Counter-clockwise: B",
        }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("button", {
          name: "Encoder 1 · Sensor 0 · Layer 0: Default · Clockwise: A",
        }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("spinbutton", {
          name: "Encoder 1 · Sensor 0 · Layer 0: Default · Tap Time",
        }),
      ).toHaveAttribute("aria-describedby", "sensor-tap-time-description-0");
      expect(firstSensor).toHaveTextContent("Time between rotation triggers");
    });

    test("keeps changes pending until 1500ms, then updates both directional bindings once", async () => {
      const {
        user,
        inputs,
        cwBinding,
        ccwBinding,
        setLayerCwBindings,
        setLayerCcwBindings,
      } = await setupSensors();
      await user.clear(inputs[0]);
      await user.type(inputs[0], "10");
      expect(inputs[0]).toHaveValue(10);
      expect(screen.getByText(/pending/i)).toBeInTheDocument();

      await advanceTime(1499);
      expect(setLayerCwBindings).not.toHaveBeenCalled();
      expect(setLayerCcwBindings).not.toHaveBeenCalled();
      expect(screen.getByText(/pending/i)).toBeInTheDocument();

      await advanceTime(1);
      expect(setLayerCwBindings).toHaveBeenCalledTimes(1);
      expect(setLayerCwBindings).toHaveBeenCalledWith(0, 0, {
        ...cwBinding,
        tapMs: 10,
      });
      expect(setLayerCcwBindings).toHaveBeenCalledTimes(1);
      expect(setLayerCcwBindings).toHaveBeenCalledWith(0, 0, {
        ...ccwBinding,
        tapMs: 10,
      });
      expect(screen.queryByText(/pending/i)).not.toBeInTheDocument();
      expect(inputs[0]).toHaveValue(10);
    });

    test("cancels the previous debounce on a new change", async () => {
      const {
        user,
        inputs,
        cwBinding,
        ccwBinding,
        setLayerCwBindings,
        setLayerCcwBindings,
      } = await setupSensors();
      await user.clear(inputs[0]);
      await user.type(inputs[0], "10");
      await advanceTime(750);
      await user.clear(inputs[0]);
      await user.type(inputs[0], "20");

      // The original deadline has passed, but the replacement is still pending.
      await advanceTime(1499);
      expect(setLayerCwBindings).not.toHaveBeenCalled();
      expect(setLayerCcwBindings).not.toHaveBeenCalled();
      await advanceTime(1);
      expect(setLayerCwBindings).toHaveBeenCalledTimes(1);
      expect(setLayerCwBindings).toHaveBeenCalledWith(0, 0, {
        ...cwBinding,
        tapMs: 20,
      });
      expect(setLayerCcwBindings).toHaveBeenCalledTimes(1);
      expect(setLayerCcwBindings).toHaveBeenCalledWith(0, 0, {
        ...ccwBinding,
        tapMs: 20,
      });
    });

    test("handles multiple sensor deadlines independently", async () => {
      const {
        user,
        inputs,
        cwBinding,
        ccwBinding,
        setLayerCwBindings,
        setLayerCcwBindings,
      } = await setupSensors(2);
      await user.clear(inputs[0]);
      await user.type(inputs[0], "10");
      await advanceTime(750);
      await user.clear(inputs[1]);
      await user.type(inputs[1], "20");

      await advanceTime(750);
      expect(setLayerCwBindings).toHaveBeenCalledTimes(1);
      expect(setLayerCwBindings).toHaveBeenLastCalledWith(0, 0, {
        ...cwBinding,
        tapMs: 10,
      });
      expect(setLayerCcwBindings).toHaveBeenCalledTimes(1);
      expect(setLayerCcwBindings).toHaveBeenLastCalledWith(0, 0, {
        ...ccwBinding,
        tapMs: 10,
      });
      expect(screen.getAllByText(/pending/i)).toHaveLength(1);

      await advanceTime(750);
      expect(setLayerCwBindings).toHaveBeenCalledTimes(2);
      expect(setLayerCwBindings).toHaveBeenLastCalledWith(1, 0, {
        ...cwBinding,
        tapMs: 20,
      });
      expect(setLayerCcwBindings).toHaveBeenCalledTimes(2);
      expect(setLayerCcwBindings).toHaveBeenLastCalledWith(1, 0, {
        ...ccwBinding,
        tapMs: 20,
      });
      expect(screen.queryByText(/pending/i)).not.toBeInTheDocument();
    });
  });

  describe("Empty State", () => {
    test("shows 'No rotary encoders detected' when no sensors", () => {
      mockUseRuntimeSensorRotate.mockReturnValue(
        createMockReturn({
          isAvailable: true,
        }),
      );

      render(
        <SensorRotationConfig
          selectedLayerId={0}
          behaviors={mockBehaviors}
          layers={mockLayers}
        />,
      );

      expect(
        screen.getByText("No rotary encoders detected"),
      ).toBeInTheDocument();
    });

    test("shows loading state", () => {
      mockUseRuntimeSensorRotate.mockReturnValue(
        createMockReturn({
          isAvailable: true,
          isLoading: true,
        }),
      );

      render(
        <SensorRotationConfig
          selectedLayerId={0}
          behaviors={mockBehaviors}
          layers={mockLayers}
        />,
      );

      expect(screen.getByText("Loading sensors...")).toBeInTheDocument();
    });
  });
});
