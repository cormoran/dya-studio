/**
 * SensorRotationConfig Component
 *
 * Displays and configures rotary encoder sensor bindings for the selected layer.
 * Shows multiple sensors horizontally with wrapping.
 */
import { BindingPreviewTooltip } from "./BindingPreviewTooltip";
import {
  useImperativeHandle,
  useState,
  useCallback,
  useEffect,
  useMemo,
  useRef,
} from "react";
import {
  IconLoader2,
  IconInfoCircle,
  IconInfoTriangle,
} from "@tabler/icons-react";
import { useRuntimeSensorRotate } from "../hooks/useRuntimeSensorRotate";
import { MEMORY_WRITE_DEBOUNCE_MS } from "../hooks/useDebouncedMemoryWrite";
import type { LayerBindings, Binding } from "../hooks/useRuntimeSensorRotate";
import type { BehaviorDefinition } from "../hooks/useKeymap";
import type { BehaviorBinding } from "../hooks/useKeymap";
import { KeycodeSelector } from "./KeycodeSelector";
import { formatBehaviorBinding } from "../lib/behaviorMetadata";
import type { KeyboardLayoutType } from "../lib/keyboardLayouts";
import { useLanguage } from "../hooks/useLanguage";

import {
  ModulePreviewContext,
  type ProcessorTarget,
} from "../contexts/ModulePreviewContext";
import type { UsePhysicalLayoutModulesReturn } from "../hooks/usePhysicalLayoutModules";
import { RotationArrow } from "./RotationArrow";
import { EditorTooltip } from "./EditorTooltip";
import { UnsupportedFeatureCard } from "./macroCombo/RuntimeListCard";

export interface EncoderEditor {
  busy: boolean;
  sensors: { index: number; name: string }[];
  read: (index: number, layerId: number) => LayerBindings | null;
  write: (
    index: number,
    layerId: number,
    key: "cwBinding" | "ccwBinding",
    binding: Binding,
  ) => Promise<boolean>;
}
export interface EncoderTarget {
  sensorIndex: number;
  direction: "clockwise" | "counterClockwise";
  currentBinding: Binding | null;
}
interface SensorRotationConfigProps {
  selector?: {
    target: EncoderTarget | null;
    onChange: (target: EncoderTarget | null) => void;
  } & Pick<
    React.ComponentProps<typeof KeycodeSelector>,
    | "presentation"
    | "floatingAnchorRef"
    | "floatingPosition"
    | "onFloatingPositionChange"
    | "toolbar"
  >;
  children?: React.ReactNode;
  physicalLayout?: UsePhysicalLayoutModulesReturn;
  openProcessor?: (target: ProcessorTarget) => void;
  aiRef?: React.RefObject<EncoderEditor | null>;
  selectedLayerId: number;
  behaviors: Map<number, BehaviorDefinition>;
  layers: Array<{ id: number; name: string }>;
  keyboardLayout?: KeyboardLayoutType;
}

export function SensorRotationConfig({
  children,
  selector,
  physicalLayout,
  openProcessor,
  aiRef,
  selectedLayerId,
  behaviors,
  layers,
  keyboardLayout,
}: SensorRotationConfigProps) {
  const { t } = useLanguage();
  const sensorRotate = useRuntimeSensorRotate();

  // Local state for sensor bindings per sensor
  const [sensorBindings, setSensorBindings] = useState<
    Map<number, LayerBindings[]>
  >(new Map());

  const [localTarget, setLocalTarget] = useState<EncoderTarget | null>(null);
  const editingConfig = selector ? selector.target : localTarget;
  const setEditingConfig = selector?.onChange ?? setLocalTarget;

  // Debounced tap time state per sensor
  const [pendingTapTimes, setPendingTapTimes] = useState<Map<number, number>>(
    new Map(),
  );
  const tapTimeTimersRef = useRef<Map<number, ReturnType<typeof setTimeout>>>(
    new Map(),
  );

  // Cleanup timers on unmount
  useEffect(() => {
    const timers = tapTimeTimersRef.current;
    return () => {
      timers.forEach((timer) => clearTimeout(timer));
      timers.clear();
    };
  }, []);

  // Load bindings for all sensors
  useEffect(() => {
    if (!sensorRotate.isAvailable || sensorRotate.sensors.length === 0) {
      return;
    }

    let cancelled = false;
    const loadAllBindings = async () => {
      const allBindings = new Map<number, LayerBindings[]>();
      for (const sensor of sensorRotate.sensors) {
        const bindings = await sensorRotate.getAllLayerBindings(sensor.index);
        if (cancelled) return;
        if (bindings) allBindings.set(sensor.index, bindings);
      }
      setSensorBindings(allBindings);
    };
    void loadAllBindings();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    sensorRotate.sensors,
    sensorRotate.isAvailable,
    sensorRotate.getAllLayerBindings,
  ]);

  // Get bindings for a specific sensor and layer
  const getBindingsForLayer = useCallback(
    (sensorIndex: number, layerId: number): LayerBindings | null => {
      const bindings = sensorBindings.get(sensorIndex);
      if (!bindings) return null;
      return bindings.find((b) => b.layer === layerId) ?? null;
    },
    [sensorBindings],
  );

  useImperativeHandle(aiRef, () => ({
    busy:
      editingConfig !== null ||
      pendingTapTimes.size > 0 ||
      sensorRotate.isLoading,
    sensors: sensorRotate.sensors,
    read: getBindingsForLayer,
    async write(index, layer, key, binding) {
      const set =
        key === "cwBinding"
          ? sensorRotate.setLayerCwBindings
          : sensorRotate.setLayerCcwBindings;
      if (!(await set(index, layer, binding))) return false;
      setSensorBindings((previous) => {
        const next = new Map(previous);
        const entries = next.get(index) ?? [];
        const old = entries.find((row) => row.layer === layer) ?? {
          layer,
          cwBinding: undefined,
          ccwBinding: undefined,
        };
        next.set(index, [
          ...entries.filter((row) => row.layer !== layer),
          { ...old, [key]: binding },
        ]);
        return next;
      });
      return true;
    },
  }));
  // Handle clicking on a sensor binding to edit it
  const handleBindingClick = useCallback(
    (sensorIndex: number, direction: "clockwise" | "counterClockwise") => {
      const layerBindings = getBindingsForLayer(sensorIndex, selectedLayerId);

      const currentBinding =
        direction === "clockwise"
          ? (layerBindings?.cwBinding ?? null)
          : (layerBindings?.ccwBinding ?? null);

      setEditingConfig({
        sensorIndex,
        direction,
        currentBinding,
      });
    },
    [getBindingsForLayer, selectedLayerId, setEditingConfig],
  );

  // Handle behavior selection from the dialog
  const handleBehaviorSelect = useCallback(
    async (binding: BehaviorBinding) => {
      if (!editingConfig) return;

      // Close this target before the RPC so its response cannot close a newer editor.
      setEditingConfig(null);
      const { sensorIndex, direction } = editingConfig;
      const layerBindings = getBindingsForLayer(sensorIndex, selectedLayerId);

      let success = false;
      let newBinding: Binding;
      if (direction === "clockwise") {
        newBinding = {
          behaviorId: binding.behaviorId,
          param1: binding.param1,
          param2: binding.param2,
          tapMs: layerBindings?.cwBinding?.tapMs || 5,
        };
        success = await sensorRotate.setLayerCwBindings(
          sensorIndex,
          selectedLayerId,
          newBinding,
        );
      } else if (direction === "counterClockwise") {
        newBinding = {
          behaviorId: binding.behaviorId,
          param1: binding.param1,
          param2: binding.param2,
          tapMs: layerBindings?.ccwBinding?.tapMs || 5,
        };
        success = await sensorRotate.setLayerCcwBindings(
          sensorIndex,
          selectedLayerId,
          newBinding,
        );
      } else {
        return;
      }
      if (success) {
        // Update local state optimistically
        setSensorBindings((prev) => {
          const newBindings = new Map(prev);
          const sensorBindingsList = newBindings.get(sensorIndex) ?? [];
          const latest = sensorBindingsList.find(
            (row) => row.layer === selectedLayerId,
          );
          const updatedBindings = sensorBindingsList.filter(
            (b) => b.layer !== selectedLayerId,
          );
          updatedBindings.push({
            layer: selectedLayerId,
            cwBinding:
              direction === "clockwise" ? newBinding : latest?.cwBinding,
            ccwBinding:
              direction === "counterClockwise"
                ? newBinding
                : latest?.ccwBinding,
          });
          newBindings.set(sensorIndex, updatedBindings);
          return newBindings;
        });
      }
    },
    [
      editingConfig,
      getBindingsForLayer,
      selectedLayerId,
      sensorRotate,
      setEditingConfig,
    ],
  );

  // Handle tap time change with debouncing
  const handleTapTimeChange = useCallback(
    (sensorIndex: number, newTapMs: number) => {
      // Update pending state immediately for UI feedback
      setPendingTapTimes((prev) => {
        const newMap = new Map(prev);
        newMap.set(sensorIndex, newTapMs);
        return newMap;
      });

      // Clear existing timer for this sensor
      const existingTimer = tapTimeTimersRef.current.get(sensorIndex);
      if (existingTimer) {
        clearTimeout(existingTimer);
      }

      // Set new debounced timer
      const timer = setTimeout(async () => {
        const layerBindings = getBindingsForLayer(sensorIndex, selectedLayerId);
        const cwBinding = layerBindings?.cwBinding;
        const ccwBinding = layerBindings?.ccwBinding;

        // Update both bindings for this sensor/layer
        if (cwBinding) {
          await sensorRotate.setLayerCwBindings(sensorIndex, selectedLayerId, {
            ...cwBinding,
            tapMs: newTapMs,
          });
        }
        if (ccwBinding) {
          await sensorRotate.setLayerCcwBindings(sensorIndex, selectedLayerId, {
            ...ccwBinding,
            tapMs: newTapMs,
          });
        }

        // Update local state
        setSensorBindings((prev) => {
          const newBindings = new Map(prev);
          const sensorBindingsList = newBindings.get(sensorIndex) ?? [];
          const updatedBindings = sensorBindingsList.filter(
            (b) => b.layer !== selectedLayerId,
          );
          updatedBindings.push({
            layer: selectedLayerId,
            cwBinding: cwBinding
              ? { ...cwBinding, tapMs: newTapMs }
              : undefined,
            ccwBinding: ccwBinding
              ? { ...ccwBinding, tapMs: newTapMs }
              : undefined,
          });
          newBindings.set(sensorIndex, updatedBindings);
          return newBindings;
        });

        // Clear pending state
        setPendingTapTimes((prev) => {
          const newMap = new Map(prev);
          newMap.delete(sensorIndex);
          return newMap;
        });

        tapTimeTimersRef.current.delete(sensorIndex);
      }, MEMORY_WRITE_DEBOUNCE_MS);

      tapTimeTimersRef.current.set(sensorIndex, timer);
    },
    [getBindingsForLayer, selectedLayerId, sensorRotate],
  );

  // Get display name for a sensor binding
  const getBindingDisplayName = useCallback(
    (binding: Binding | null | undefined): string => {
      if (!binding || binding.behaviorId === 0) {
        return t("Trans");
      }
      const behavior = behaviors.get(binding.behaviorId);
      if (!behavior) {
        return t("Behavior {{id}}", { id: binding.behaviorId });
      }
      return formatBehaviorBinding(binding, behavior, {
        // Skip passing layers to displayShortName
        layers: layers,
        keyboardLayout: keyboardLayout,
      });
    },
    [behaviors, layers, keyboardLayout, t],
  );

  // Convert Binding to BehaviorBinding for KeycodeSelector
  const currentBindingForSelector = useMemo(() => {
    if (!editingConfig || !editingConfig.currentBinding) return null;
    return {
      behaviorId: editingConfig.currentBinding.behaviorId,
      param1: editingConfig.currentBinding.param1,
      param2: editingConfig.currentBinding.param2,
    };
  }, [editingConfig]);

  const behaviorQuickSelects = useMemo(
    () => ["kp", "mmv", "msc", "none", "transparent"],
    [],
  );

  const selectedLayer = layers.find((layer) => layer.id === selectedLayerId);
  const selectedLayerLabel = selectedLayer
    ? `${t("Layer {{id}}", { id: selectedLayerId })}: ${selectedLayer.name}`
    : t("Layer {{id}}", { id: selectedLayerId });

  const selectorTargetLabel = useMemo(() => {
    if (!editingConfig) return undefined;
    const sensor = sensorRotate.sensors.find(
      ({ index }) => index === editingConfig.sensorIndex,
    );
    const sensorLabel =
      sensor?.name || `${t("Rotary Encoder")} ${editingConfig.sensorIndex}`;
    const sensorIdentifier = t("Sensor {{id}}", {
      id: editingConfig.sensorIndex,
    });
    const direction =
      editingConfig.direction === "clockwise"
        ? t("Clockwise")
        : t("Counter-clockwise");

    return `${sensorLabel} · ${sensorIdentifier} · ${selectedLayerLabel} · ${direction}`;
  }, [editingConfig, selectedLayerLabel, sensorRotate.sensors, t]);

  function encoder(index: number) {
    const sensor = sensorRotate.sensors.find((s) => s.index === index);
    if (!sensorRotate.isAvailable || !sensor || !sensorBindings.has(index))
      return;
    const bindings = getBindingsForLayer(index, selectedLayerId);
    return {
      name: sensor.name || t("Sensor {{id}}", { id: index }),
      label: [
        sensor.name,
        t("Sensor {{id}}", { id: index }),
        selectedLayerLabel,
      ]
        .filter(Boolean)
        .join(" · "),
      cw: getBindingDisplayName(bindings?.cwBinding),
      ccw: getBindingDisplayName(bindings?.ccwBinding),
      edit: (direction: "clockwise" | "counterClockwise") =>
        handleBindingClick(index, direction),
    };
  }

  const preview = (
    <ModulePreviewContext.Provider
      value={{ encoder, openProcessor, loadingSensors: sensorRotate.isLoading }}
    >
      {children}
    </ModulePreviewContext.Provider>
  );
  if (!sensorRotate.isAvailable)
    return (
      <>
        {preview}
        <UnsupportedFeatureCard title={t("Rotary Encoder Configuration")} />
      </>
    );

  return (
    <>
      {preview}
      <div className="glass-card mt-6 p-4 sm:p-6">
        <h3 className="text-sm font-medium text-[var(--color-text)] mb-2">
          {t("Rotary Encoder Configuration")}
        </h3>

        <div className="mb-2">
          <span className="text-xs text-[var(--color-text-muted)]">
            {t("The value is saved in real-time upon selection for now.")}
          </span>
        </div>

        {/* Sensors Grid */}
        <div className="flex flex-wrap gap-4">
          {sensorRotate.sensors.map((sensor) => {
            const layerBindings = getBindingsForLayer(
              sensor.index,
              selectedLayerId,
            );
            const cwBinding = layerBindings?.cwBinding;
            const ccwBinding = layerBindings?.ccwBinding;
            const sensorLabel =
              sensor.name || `${t("Rotary Encoder")} ${sensor.index}`;
            const sensorIdentifier = t("Sensor {{id}}", { id: sensor.index });
            const sensorContext = `${sensorLabel} · ${sensorIdentifier} · ${selectedLayerLabel}`;
            const headingId = `sensor-${sensor.index}-heading`;
            const tapTimeDescriptionId = `sensor-tap-time-description-${sensor.index}`;

            return (
              <fieldset
                key={sensor.index}
                aria-labelledby={headingId}
                className="flex-1 min-w-0 basis-[280px] max-w-[400px] p-4 rounded-lg bg-[var(--color-surface)] border border-[var(--color-border)]"
              >
                {/* Sensor Name */}
                <legend id={headingId} className="sr-only">
                  {sensorContext}
                </legend>
                <div className="flex w-full items-center gap-2 mb-4">
                  <div className="w-8 h-8 rounded-full bg-[var(--color-electric)]/10 border border-[var(--color-electric)]/20 flex items-center justify-center">
                    <span className="text-xs font-mono text-[var(--color-electric)]">
                      {sensor.index}
                    </span>
                  </div>
                  <div>
                    <p className="text-sm font-medium text-[var(--color-text)]">
                      {sensorLabel}
                    </p>
                    <p className="text-xs text-[var(--color-text-muted)]">
                      {selectedLayerLabel}
                    </p>
                  </div>
                  {physicalLayout &&
                    !physicalLayout.isLoading &&
                    !physicalLayout.modules.some(
                      (m) => m.enabled && m.sensorIndex === sensor.index,
                    ) && (
                      <EditorTooltip
                        tapToOpen
                        content={
                          !physicalLayout.isAvailable
                            ? t("Physical layout module unavailable.")
                            : t("No matching encoder in the physical layout.")
                        }
                      >
                        <button
                          type="button"
                          className="text-[var(--color-text-muted)] cursor-help"
                          aria-label={t("Physical layout")}
                        >
                          <IconInfoCircle size={16} />
                        </button>
                      </EditorTooltip>
                    )}
                </div>

                {/* Rotation Bindings */}
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-2">
                    {/* Counter-clockwise */}
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 mb-1">
                        <RotationArrow clockwise={false} />
                        <span className="text-xs text-[var(--color-text-muted)]">
                          {t("Counter-clockwise")}
                        </span>
                      </div>
                      <BindingPreviewTooltip
                        context={`${sensorLabel} · ${t("Counter-clockwise")}`}
                        value={getBindingDisplayName(ccwBinding)}
                      >
                        <button
                          className="encoder-binding-trigger w-full min-h-9 px-3 py-2 rounded-md bg-[var(--color-border)] hover:bg-[var(--color-border-hover)] text-left text-sm break-words text-[var(--color-text-secondary)] transition-colors"
                          aria-label={`${sensorContext} · ${t("Counter-clockwise")}: ${getBindingDisplayName(ccwBinding)}`}
                          onClick={() =>
                            handleBindingClick(sensor.index, "counterClockwise")
                          }
                        >
                          {getBindingDisplayName(ccwBinding)}
                        </button>
                      </BindingPreviewTooltip>
                    </div>
                    {/* Clockwise */}
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 mb-1">
                        <RotationArrow clockwise />
                        <span className="text-xs text-[var(--color-text-muted)]">
                          {t("Clockwise")}
                        </span>
                      </div>
                      <BindingPreviewTooltip
                        context={`${sensorLabel} · ${t("Clockwise")}`}
                        value={getBindingDisplayName(cwBinding)}
                      >
                        <button
                          className="encoder-binding-trigger w-full min-h-9 px-3 py-2 rounded-md bg-[var(--color-border)] hover:bg-[var(--color-border-hover)] text-left text-sm break-words text-[var(--color-text-secondary)] transition-colors"
                          aria-label={`${sensorContext} · ${t("Clockwise")}: ${getBindingDisplayName(cwBinding)}`}
                          onClick={() =>
                            handleBindingClick(sensor.index, "clockwise")
                          }
                        >
                          {getBindingDisplayName(cwBinding)}
                        </button>
                      </BindingPreviewTooltip>
                    </div>
                  </div>

                  {/* Tap Time */}
                  <div>
                    <div className="grid grid-cols-2 items-center gap-2 mb-1">
                      <label
                        htmlFor={`sensor-tap-time-${sensor.index}`}
                        className="text-xs text-[var(--color-text-muted)]"
                      >
                        {t("Tap Time")}
                      </label>
                      <div className="flex min-w-0 h-9 items-center rounded-md bg-[var(--color-surface)] border border-[var(--color-border)] focus-within:border-[var(--color-electric)]">
                        <input
                          id={`sensor-tap-time-${sensor.index}`}
                          type="number"
                          min={1}
                          className="w-full min-w-0 h-full px-3 rounded-md text-base tablet:text-sm tabular-nums text-[var(--color-text-secondary)] bg-transparent focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-electric)] text-right"
                          aria-label={`${sensorContext} · ${t("Tap Time")}`}
                          aria-describedby={tapTimeDescriptionId}
                          value={
                            pendingTapTimes.get(sensor.index) ??
                            cwBinding?.tapMs ??
                            ccwBinding?.tapMs ??
                            5
                          }
                          step={5}
                          onChange={(e) => {
                            const newTapMs = Number(e.target.value);
                            handleTapTimeChange(sensor.index, newTapMs);
                          }}
                        />
                        <span className="shrink-0 pr-3 text-xs text-[var(--color-text-muted)]">
                          ms
                        </span>
                      </div>
                    </div>
                    <div className="text-xs text-[var(--color-text-muted)] flex flex-wrap items-center gap-1 justify-between my-2">
                      <span id={tapTimeDescriptionId}>
                        {t("Time between rotation triggers")}
                      </span>
                      {pendingTapTimes.has(sensor.index) && (
                        <span className="text-[var(--color-electric)] ml-1">
                          {t("pending to save...")}
                        </span>
                      )}
                    </div>
                  </div>
                  {(pendingTapTimes.get(sensor.index) ??
                    cwBinding?.tapMs ??
                    ccwBinding?.tapMs ??
                    5) < 20 && (
                    <div className="text-xs text-[var(--color-text-muted)] opacity-70">
                      <IconInfoTriangle size={14} className="inline mr-1" />
                      {t(
                        "For scroll or mouse move, tap time need to be > behavior-input-two-axis's trigger-period-ms (default 16ms).",
                      )}
                    </div>
                  )}
                </div>
              </fieldset>
            );
          })}
        </div>

        {/* Loading State */}
        {sensorRotate.isLoading && (
          <div className="flex items-center justify-center gap-2 py-4">
            <IconLoader2
              size={16}
              className="animate-spin text-[var(--color-electric)]"
            />
            <span className="text-sm text-[var(--color-text-muted)]">
              {t("Loading sensors...")}
            </span>
          </div>
        )}

        {/* Empty State */}
        {!sensorRotate.isLoading &&
          sensorRotate.sensors.length === 0 &&
          sensorRotate.isAvailable && (
            <div className="text-center py-4">
              <p className="text-sm text-[var(--color-text-muted)]">
                {t("No rotary encoders detected")}
              </p>
            </div>
          )}
      </div>

      {/* Behavior Selector Dialog */}
      <KeycodeSelector
        open={editingConfig !== null}
        selectionKey={
          editingConfig
            ? `${selectedLayerId}:${editingConfig.sensorIndex}:${editingConfig.direction}`
            : undefined
        }
        presentation={selector?.presentation}
        modalLayer="nested"
        toolbar={selector?.toolbar}
        floatingAnchorRef={selector?.floatingAnchorRef}
        floatingPosition={selector?.floatingPosition}
        onFloatingPositionChange={selector?.onFloatingPositionChange}
        targetLabel={selectorTargetLabel}
        onClose={() => setEditingConfig(null)}
        onSelect={handleBehaviorSelect}
        currentBinding={currentBindingForSelector}
        behaviors={behaviors}
        layers={layers}
        keyboardLayout={keyboardLayout}
        behaviorQuickSelects={behaviorQuickSelects}
      />
    </>
  );
}
