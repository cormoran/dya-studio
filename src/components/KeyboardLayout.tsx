import type { useHallScan } from "../hooks/useHallScan";
/**
 * KeyboardLayout Component
 *
 * Renders the physical keyboard layout based on KeyPhysicalAttrs.
 * Handles key selection, modification display, and interaction.
 * Responsive to window size with min/max limits.
 */
import { BindingPreviewTooltip } from "./BindingPreviewTooltip";
import { useMemo, useCallback, useState, useEffect, useRef } from "react";
import { IconLink } from "@tabler/icons-react";

import { PhysicalKey } from "./PhysicalKey";
import { PhysicalLayoutModule } from "./PhysicalLayoutModule";
import type {
  PhysicalLayout,
  KeyPhysicalAttrs,
  Layer,
  BehaviorBinding,
  BehaviorDefinition,
} from "../hooks/useKeymap";
import type { PhysicalLayoutModulePresentation } from "../hooks/usePhysicalLayoutModules";
import { formatBehaviorBinding } from "../lib/behaviorMetadata";
import type { KeyboardLayoutType } from "../lib/keyboardLayouts";
import type { Combo } from "../hooks/useRuntimeCombo";
import { hasLayer } from "./macroCombo/comboUtils";
import {
  adjacentComboCenter,
  comboPreviewCenter,
  extraBindingSlot,
} from "./comboPreview";
import { useComboDrag } from "./useComboDrag";
import { useLanguage } from "../hooks/useLanguage";

// Base unit size for 1U key in pixels at scale 1.0
const BASE_UNIT_SIZE = 54;
// Min and max scale limits for responsive sizing
const MIN_SCALE = 0.8;
const MAX_SCALE = 1.2;

interface KeyboardLayoutProps {
  touchDetails?: boolean;
  hall?: ReturnType<typeof useHallScan>["current"];
  onEditHall?: (position: number) => void;
  /** Physical layout configuration */
  layout: PhysicalLayout;
  /** Current layer to display */
  layer: Layer;
  /** Array of all available layers */
  layers: Layer[];
  /** Map of behavior definitions */
  behaviors: Map<number, BehaviorDefinition>;
  /** Map of original bindings (unused but kept for potential future use) */
  // originalBindings: Map<string, BehaviorBinding>;
  /** Currently selected key position (or null) */
  selectedKey: number | null;
  /** Callback when a key is clicked */
  onKeyClick: (keyPosition: number) => void;
  /** Callback to reset a key to original */
  onKeyReset: (keyPosition: number) => void;
  /** Callback to reset a key to its hard-coded default (optional; only wired
   * when the fast-keymap subsystem is present) */
  onKeyResetToDefault?: (keyPosition: number) => void;
  /** Function to check if a binding is modified */
  isBindingModified: (layerId: number, keyPosition: number) => boolean;
  /** Whether a position's ORIGINAL (last-saved) binding is still known
   * (optional; defaults to always-known). When it returns false for a modified
   * key, the tooltip shows "original: unknown" and the per-key reset reverts to
   * the hard-coded default instead of the original. */
  isBindingOriginalKnown?: (layerId: number, keyPosition: number) => boolean;
  /** Function to check if a binding's persisted value differs from the default
   * keymap (optional; only available when the fast-keymap subsystem is present) */
  isBindingChangedFromDefault?: (
    layerId: number,
    keyPosition: number,
  ) => boolean;
  /** Function to get original binding */
  getOriginalBinding: (
    layerId: number,
    keyPosition: number,
  ) => BehaviorBinding | null;
  /** Function to get the hard-coded default binding (optional; only available
   * when the fast-keymap subsystem is present) */
  getDefaultBinding?: (
    layerId: number,
    keyPosition: number,
  ) => BehaviorBinding | null;
  /** Keyboard layout for keycode display */
  keyboardLayout?: KeyboardLayoutType;
  /** Optional non-key physical modules from custom physical layout RPC */
  modules?: PhysicalLayoutModulePresentation[];
  /** Key positions currently highlighted in the preview */
  highlightedKeys?: ReadonlySet<number>;
  /** Runtime macro summaries for macro behavior display */
  runtimeMacros?: Array<{ slot: number; name?: string }>;
  /** Accessible name for the keyboard preview region */
  ariaLabel?: string;
  /** Runtime combos shown on this layer. Omitted in the combo position editor. */
  combos?: Combo[];
  onComboClick?: (combo: Combo) => void;
  onComboDrop?: (combo: Combo, positions: number[]) => void;
  isActive?: boolean;
}

type LayoutGeometry = Pick<
  KeyPhysicalAttrs,
  "width" | "height" | "x" | "y" | "r" | "rx" | "ry"
>;

function rotationDegrees(centidegrees: number) {
  return centidegrees / 100;
}

function rotatedCorners(geometry: LayoutGeometry) {
  const corners = [
    { x: geometry.x, y: geometry.y },
    { x: geometry.x + geometry.width, y: geometry.y },
    { x: geometry.x + geometry.width, y: geometry.y + geometry.height },
    { x: geometry.x, y: geometry.y + geometry.height },
  ];

  if (!geometry.r) {
    return corners;
  }

  const radians = rotationDegrees(geometry.r) * (Math.PI / 180);
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);

  return corners.map((corner) => {
    const dx = corner.x - geometry.rx;
    const dy = corner.y - geometry.ry;
    return {
      x: geometry.rx + dx * cos - dy * sin,
      y: geometry.ry + dx * sin + dy * cos,
    };
  });
}

export function KeyboardLayout({
  layout,
  layer,
  layers,
  behaviors,
  selectedKey,
  onKeyClick,
  onKeyReset,
  onKeyResetToDefault,
  isBindingModified,
  isBindingOriginalKnown,
  isBindingChangedFromDefault,
  getOriginalBinding,
  getDefaultBinding,
  keyboardLayout,
  modules = [],
  highlightedKeys,
  touchDetails = false,
  hall,
  onEditHall,
  runtimeMacros = [],
  ariaLabel,
  combos = [],
  onComboClick,
  onComboDrop,
  isActive = true,
}: KeyboardLayoutProps) {
  const { t } = useLanguage();
  const containerRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1.0);
  const { drag, handlers: comboDragHandlers } = useComboDrag(
    layout.keys,
    `${layer.id}:${isActive}:${scale}`,
    isActive ? onComboDrop : undefined,
  );

  // Calculate raw layout bounds (at scale 1.0)
  const rawBounds = useMemo(() => {
    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity;

    const geometries: LayoutGeometry[] = [
      ...layout.keys,
      ...modules.map((module) => module.attrs),
    ];

    if (geometries.length === 0) {
      return {
        width: 200,
        height: 160,
        offsetX: 10,
        offsetY: 30,
      };
    }

    geometries.flatMap(rotatedCorners).forEach((point) => {
      const x = (point.x / 100) * BASE_UNIT_SIZE;
      const y = (point.y / 100) * BASE_UNIT_SIZE;

      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    });

    return {
      width: maxX - minX + 20,
      height: maxY - minY + 60,
      offsetX: -minX + 10,
      offsetY: -minY + 30,
    };
  }, [layout.keys, modules]);

  // Calculate responsive scale based on container width
  useEffect(() => {
    const updateScale = () => {
      if (!containerRef.current) return;

      const containerWidth = containerRef.current.clientWidth;
      // Calculate scale to fit the layout in the container with some padding
      const targetWidth = containerWidth - 32; // 16px padding on each side
      const naturalScale = targetWidth / rawBounds.width;

      // Clamp scale between min and max
      const newScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, naturalScale));
      setScale(newScale);
    };

    updateScale();

    // Create ResizeObserver for responsive updates (with fallback for older browsers)
    if (typeof ResizeObserver !== "undefined") {
      const resizeObserver = new ResizeObserver(updateScale);
      if (containerRef.current) {
        resizeObserver.observe(containerRef.current);
      }
      return () => resizeObserver.disconnect();
    } else {
      // Fallback: use window resize event
      window.addEventListener("resize", updateScale);
      return () => window.removeEventListener("resize", updateScale);
    }
  }, [rawBounds.width]);

  // Calculate scaled bounds
  const bounds = useMemo(
    () => ({
      width: rawBounds.width * scale,
      height: rawBounds.height * scale,
      offsetX: rawBounds.offsetX * scale,
      offsetY: rawBounds.offsetY * scale,
    }),
    [rawBounds, scale],
  );

  // Get display name for a key at position
  const getKeyDisplayName = useCallback(
    (_keyPosition: number, binding: BehaviorBinding | undefined): string => {
      if (!binding) return "—";
      const behavior = behaviors.get(binding.behaviorId) || null;
      return formatBehaviorBinding(binding, behavior, {
        shortFormat: true,
        layers: layers,
        keyboardLayout,
        runtimeMacros,
      });
    },
    [behaviors, layers, keyboardLayout, runtimeMacros],
  );

  const getKeyLongDisplayName = useCallback(
    (_keyPosition: number, binding: BehaviorBinding | undefined): string => {
      if (!binding) return "—";
      const behavior = behaviors.get(binding.behaviorId) || null;
      return formatBehaviorBinding(binding, behavior, {
        layers: layers,
        keyboardLayout,
        runtimeMacros,
      });
    },
    [behaviors, layers, keyboardLayout, runtimeMacros],
  );

  // Get original display name for tooltip
  const getOriginalDisplayName = useCallback(
    (keyPosition: number): string | undefined => {
      const original = getOriginalBinding(layer.id, keyPosition);
      if (!original) return undefined;
      const behavior = behaviors.get(original.behaviorId) || null;
      return formatBehaviorBinding(original, behavior, {
        layers: layers,
        keyboardLayout,
        runtimeMacros,
      });
    },
    [
      getOriginalBinding,
      layer,
      behaviors,
      layers,
      keyboardLayout,
      runtimeMacros,
    ],
  );

  // Get default-binding display name for tooltip
  const getDefaultDisplayName = useCallback(
    (keyPosition: number): string | undefined => {
      const def = getDefaultBinding?.(layer.id, keyPosition);
      if (!def) return undefined;
      const behavior = behaviors.get(def.behaviorId) || null;
      return formatBehaviorBinding(def, behavior, {
        layers: layers,
        keyboardLayout,
        runtimeMacros,
      });
    },
    [
      getDefaultBinding,
      layer,
      behaviors,
      layers,
      keyboardLayout,
      runtimeMacros,
    ],
  );

  // Get full binding description for tooltip
  const getBindingDescription = useCallback(
    (binding: BehaviorBinding | undefined): string => {
      if (!binding) return "No binding";
      const behavior = behaviors.get(binding.behaviorId) || null;
      const behaviorName =
        behavior?.displayName || `Behavior ${binding.behaviorId}`;
      return `${behaviorName} (param1: ${binding.param1}, param2: ${binding.param2})`;
    },
    [behaviors],
  );

  const visibleCombos = combos.filter(
    (combo) =>
      combo.enabled &&
      (combo.layerMask === 0 || hasLayer(combo.layerMask, layer.id)),
  );
  // Keep the card and preview numbering stable across layer filtering.
  const comboNumbers = new Map(
    combos.map((combo, position) => [combo.index, position + 1]),
  );
  const comboLabels = visibleCombos.map((combo) => ({
    combo,
    label: getKeyLongDisplayName(-1, combo.behavior),
    center: comboPreviewCenter(layout.keys, combo.keyPositions),
    number: comboNumbers.get(combo.index) ?? 1,
  }));

  const centers = comboLabels.flatMap(
    ({ combo, center }) =>
      (drag?.index === combo.index ? drag.center : center) ?? [],
  );
  return (
    <div
      ref={containerRef}
      className="relative overflow-auto w-full"
      role="group"
      aria-label={ariaLabel}
    >
      <div
        className="relative mx-auto"
        style={{
          width: `${bounds.width}px`,
          height: `${bounds.height}px`,
        }}
      >
        {layout.keys.map((key, position) => {
          const binding = layer.bindings[position];
          const sensor = hall?.keys.get(position);
          const extra = sensor?.value.extra;
          const modified = isBindingModified(layer.id, position);
          const originalKnown =
            isBindingOriginalKnown?.(layer.id, position) ?? true;
          const changedFromDefault =
            isBindingChangedFromDefault?.(layer.id, position) ?? false;
          // Show the default binding both as the "changed-from-default"
          // reference and as the fall-back reference for a modified key whose
          // original was lost (unknown).
          const showDefault =
            changedFromDefault || (modified && !originalKnown);

          // Adjust position with offset for centering
          const adjustedKey: KeyPhysicalAttrs = {
            ...key,
            x: key.x + (rawBounds.offsetX / BASE_UNIT_SIZE) * 100,
            y: key.y + (rawBounds.offsetY / BASE_UNIT_SIZE) * 100,
            // The pivot is in layout coordinates, so translate it with the key.
            rx: key.rx + (rawBounds.offsetX / BASE_UNIT_SIZE) * 100,
            ry: key.ry + (rawBounds.offsetY / BASE_UNIT_SIZE) * 100,
          };

          return (
            <PhysicalKey
              key={position}
              touchDetails={touchDetails && isActive}
              attrs={adjustedKey}
              keyPosition={position}
              hall={
                sensor && hall?.session && onEditHall
                  ? {
                      ...sensor,
                      levels: hall.session.levels,
                      slot: extra
                        ? extraBindingSlot(key, centers, BASE_UNIT_SIZE * scale)
                        : undefined,
                      extraName: extra
                        ? behaviors.has(extra.behaviorId)
                          ? getKeyLongDisplayName(position, extra)
                          : getBindingDescription(extra)
                        : undefined,
                      edit: () => onEditHall(position),
                    }
                  : undefined
              }
              binding={binding}
              isModified={modified}
              isOriginalKnown={originalKnown}
              isChangedFromDefault={changedFromDefault}
              displayName={getKeyDisplayName(position, binding)}
              longDisplayName={getKeyLongDisplayName(position, binding)}
              originalDisplayName={
                modified && originalKnown
                  ? getOriginalDisplayName(position)
                  : undefined
              }
              defaultDisplayName={
                showDefault ? getDefaultDisplayName(position) : undefined
              }
              bindingDescription={getBindingDescription(binding)}
              isSelected={selectedKey === position}
              isHighlighted={
                (!sensor && highlightedKeys?.has(position)) ||
                (drag?.positions.length === 2 &&
                  drag.positions.includes(position))
              }
              onClick={() => onKeyClick(position)}
              onReset={() => onKeyReset(position)}
              onResetToDefault={
                onKeyResetToDefault
                  ? () => onKeyResetToDefault(position)
                  : undefined
              }
              scale={scale}
              combos={comboLabels
                .filter(({ combo }) => combo.keyPositions.includes(position))
                .map(({ combo, label, center, number }) => ({
                  index: combo.index,
                  name: combo.name,
                  label,
                  showBadge:
                    center === null ||
                    adjacentComboCenter(layout.keys, combo.keyPositions) ===
                      null,
                  badgeNumber: number,
                }))}
            />
          );
        })}
        {modules.map((module) => {
          const adjustedModule: PhysicalLayoutModulePresentation = {
            ...module,
            attrs: {
              ...module.attrs,
              x: module.attrs.x + (rawBounds.offsetX / BASE_UNIT_SIZE) * 100,
              y: module.attrs.y + (rawBounds.offsetY / BASE_UNIT_SIZE) * 100,
              rx: module.attrs.rx + (rawBounds.offsetX / BASE_UNIT_SIZE) * 100,
              ry: module.attrs.ry + (rawBounds.offsetY / BASE_UNIT_SIZE) * 100,
            },
          };

          return (
            <PhysicalLayoutModule
              key={module.identifier}
              module={adjustedModule}
              layer={layer}
              scale={scale}
            />
          );
        })}
        {comboLabels.map(({ combo, label, center: originalCenter }) => {
          const center =
            drag?.index === combo.index ? drag.center : originalCenter;
          return center ? (
            <BindingPreviewTooltip
              key={`combo-${combo.index}`}
              context={t("Combo")}
              value={`${combo.name || `${t("Combo")} ${combo.index}`} · ${label}`}
            >
              <button
                type="button"
                className="absolute z-10 rounded border border-[var(--color-border)] bg-[var(--color-surface-elevated)] text-[var(--color-electric)] shadow-md hover:border-[var(--color-electric)]/60 hover:bg-[var(--color-surface-elevated)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-electric)]"
                {...comboDragHandlers(
                  combo,
                  originalCenter!,
                  (BASE_UNIT_SIZE * scale) / 100,
                )}
                data-dragging={drag?.index === combo.index || undefined}
                style={{
                  touchAction: onComboDrop ? "none" : undefined,
                  userSelect: "none",
                  cursor: onComboDrop
                    ? drag?.index === combo.index
                      ? "grabbing"
                      : "grab"
                    : undefined,
                  outline:
                    drag?.index === combo.index
                      ? `2px solid var(${drag.positions.length === 2 ? "--color-electric" : "--color-warning"})`
                      : undefined,
                  width: BASE_UNIT_SIZE * scale * 0.5,
                  height: BASE_UNIT_SIZE * scale * 0.5,
                  left:
                    (center.x / 100) * BASE_UNIT_SIZE * scale +
                    bounds.offsetX -
                    BASE_UNIT_SIZE * scale * 0.25,
                  top:
                    (center.y / 100) * BASE_UNIT_SIZE * scale +
                    bounds.offsetY -
                    BASE_UNIT_SIZE * scale * 0.25,
                }}
                onClick={() => onComboClick?.(combo)}
                aria-label={`${t("Combo")} ${combo.name || combo.index}: ${label}`}
              >
                <IconLink
                  className="absolute left-px top-px"
                  size={7}
                  aria-hidden="true"
                />
                <span className="flex h-full w-full items-center justify-center truncate px-0.5 text-[10px] font-semibold leading-none">
                  {label}
                </span>
              </button>
            </BindingPreviewTooltip>
          ) : null;
        })}
      </div>
    </div>
  );
}
