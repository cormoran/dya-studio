/**
 * PhysicalKey Component
 *
 * Renders a single key in the physical keyboard layout.
 * Supports positioning, rotation, sizing, and interactive states.
 */
import type { HallLevels } from "../hooks/useHallScan";
import type { Thresholds } from "../proto/cormoran/hall/hall";
import {
  useEffect,
  useSyncExternalStore,
  useState,
  useMemo,
  useRef,
  useLayoutEffect,
} from "react";
import * as Popover from "@radix-ui/react-popover";
import * as Tooltip from "@radix-ui/react-tooltip";
import {
  IconAdjustmentsHorizontal,
  IconPencil,
  IconMagnet,
  IconArrowBigUp,
  IconBrandWindows,
  IconChevronUp,
  IconCommand,
  IconHistory,
  IconOption,
  IconRotateClockwise,
  IconSpace,
  IconLink,
} from "@tabler/icons-react";
import type { KeyPhysicalAttrs, BehaviorBinding } from "../hooks/useKeymap";
import { getKanaLegend } from "../lib/keyboardLayouts";
import { useLanguage } from "../hooks/useLanguage";

// Base unit size for 1U key in pixels at scale 1.0
const BASE_UNIT_SIZE = 54;

const noSubscription = () => () => {};
interface PhysicalKeyProps {
  touchDetails?: boolean;
  hall?: {
    id: number;
    value: Thresholds;
    levels: HallLevels;
    extraName?: string;
    slot?: { left: number; width: number; compact: boolean; top: boolean };
    edit: () => void;
  };
  /** Physical attributes of the key (position, size, rotation) */
  attrs: KeyPhysicalAttrs;
  /** Key position index in the layout */
  keyPosition: number;
  /** Current binding for this key */
  binding?: BehaviorBinding;
  /** Whether this key has been modified from original */
  isModified: boolean;
  /** Whether this key's ORIGINAL (last-saved) binding is still known. When
   * false and the key is modified, its saved value couldn't be recovered
   * (e.g. after a tab switch), so the tooltip shows "original: unknown" and the
   * per-key reset reverts to the hard-coded default instead of the original. */
  isOriginalKnown?: boolean;
  /** Whether this key's persisted binding differs from the hard-coded default
   * keymap (a modest, informational highlight, distinct from `isModified`). */
  isChangedFromDefault?: boolean;
  /** Default-binding display name (for tooltip when changed from default) */
  defaultDisplayName?: string;
  /** Display name for the binding */
  displayName: string;
  /** Long display name (for tooltip) */
  longDisplayName?: string;
  /** Original display name (for tooltip when modified) */
  originalDisplayName?: string;
  /** Full binding description including params (for tooltip) */
  bindingDescription?: string;
  /** Whether this key is currently selected */
  isSelected: boolean;
  /** Whether this key is currently highlighted in the preview */
  isHighlighted?: boolean;
  /** Callback when key is clicked */
  onClick: () => void;
  /** Callback to reset this key to original */
  onReset: () => void;
  /** Callback to reset this key to its hard-coded default (optional) */
  onResetToDefault?: () => void;
  /** Scale factor for responsive sizing */
  scale?: number;
  combos?: Array<{
    index: number;
    name: string;
    label: string;
    showBadge: boolean;
    badgeNumber: number;
  }>;
}

export function PhysicalKey({
  attrs,
  keyPosition,
  isModified,
  isOriginalKnown = true,
  isChangedFromDefault = false,
  displayName,
  longDisplayName,
  originalDisplayName,
  defaultDisplayName,
  bindingDescription,
  isSelected,
  isHighlighted = false,
  onClick,
  onReset,
  onResetToDefault,
  scale = 1.0,
  combos = [],
  touchDetails = true,
  hall,
}: PhysicalKeyProps) {
  const { t } = useLanguage();
  const sample = useSyncExternalStore(
    hall?.levels.subscribe ?? noSubscription,
    () => hall?.levels.sample(hall.id) ?? 0,
  );
  const level = sample & 255;
  const contacts = sample >> 8;
  const stages = (contacts & 1) + (contacts >> 1);
  const fill = stageColors[stages].fill;
  const [isHovered, setIsHovered] = useState(false);
  const keyRef = useRef<HTMLButtonElement>(null);
  const labelRef = useRef<HTMLSpanElement>(null);
  const labelContentRef = useRef<HTMLSpanElement>(null);
  const accessibleName = t("Key position {{position}}: {{binding}}", {
    position: keyPosition,
    binding: longDisplayName || displayName || t("No binding"),
  });

  // Calculate dimensions and position with scale
  // ZMK uses centimils (1/100 of a key unit) for dimensions
  // Standard key unit is usually around 19.05mm = 1900 centimils
  const style = useMemo(() => {
    const unitSize = BASE_UNIT_SIZE * scale;
    const width = (attrs.width / 100) * unitSize;
    const height = (attrs.height / 100) * unitSize;
    const x = (attrs.x / 100) * unitSize;
    const y = (attrs.y / 100) * unitSize;

    // Rotation: r is in centidegrees, rx and ry are rotation center
    const rotation = attrs.r / 100;
    const rotationCenterX = (attrs.rx / 100) * unitSize;
    const rotationCenterY = (attrs.ry / 100) * unitSize;

    return {
      width: `${Math.max(width, 20)}px`,
      height: `${Math.max(height, 20)}px`,
      left: `${x}px`,
      top: `${y}px`,
      transform: rotation !== 0 ? `rotate(${rotation}deg)` : undefined,
      transformOrigin:
        rotation !== 0
          ? `${rotationCenterX - x}px ${rotationCenterY - y}px`
          : undefined,
    };
  }, [attrs, scale]);

  const legend = getKanaLegend(displayName);
  const slot = hall?.slot;
  const showExtraName =
    slot &&
    !slot.compact &&
    !(isHovered && (isModified || isChangedFromDefault));
  const extraLabel = useRef<HTMLSpanElement>(null);

  // Calculate dynamic font size based on scale
  const fontSize = useMemo(() => {
    const baseSize = 12; // base font size in px
    const scaledSize = baseSize * scale;
    return Math.max(8, Math.min(14, scaledSize)); // clamp between 8px and 14px
  }, [scale]);
  const minFontSize = attrs.height >= 75 ? 6.5 : 6;

  // Measure the rendered label (including replacement icons) at its usual size.
  // Keep short labels on one line, shrinking only when the key is too narrow.
  useLayoutEffect(() => {
    const key = keyRef.current;
    const label = labelRef.current;
    const content = labelContentRef.current;
    if (!key || !label || !content) return;

    const fitLabel = () => {
      const availableWidth = label.clientWidth;
      if (availableWidth <= 0) return;

      const extra = extraLabel.current;
      if (extra)
        extra.style.visibility =
          extra.scrollWidth > extra.clientWidth ? "hidden" : "visible";
      label.style.fontSize = `${fontSize}px`;
      content.style.display = "inline-block";
      content.style.whiteSpace = "nowrap";
      content.style.width = "max-content";
      // CSS width excludes the physical key's rotation transform.
      const contentWidth = () =>
        Number.parseFloat(getComputedStyle(content).width) ||
        content.getBoundingClientRect().width;
      const naturalWidth = contentWidth();
      const fittedSize = Math.max(
        minFontSize,
        Math.min(fontSize, (fontSize * availableWidth) / (naturalWidth || 1)),
      );
      label.style.fontSize = `${fittedSize}px`;
      // Labels that still cannot fit at the minimum retain the two-line fallback.
      if (contentWidth() > availableWidth + 0.5) {
        content.style.display = "inline";
        content.style.whiteSpace = "normal";
        content.style.width = "100%";
      }
    };

    fitLabel();
    const observer =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(fitLabel)
        : undefined;
    observer?.observe(key);
    // Themes can switch to an already-loaded font without a font-loading event.
    const themeObserver = new MutationObserver(fitLabel);
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });
    document.fonts?.addEventListener("loadingdone", fitLabel);
    return () => {
      observer?.disconnect();
      themeObserver.disconnect();
      document.fonts?.removeEventListener("loadingdone", fitLabel);
    };
  }, [
    fontSize,
    minFontSize,
    displayName,
    hall?.extraName,
    slot?.width,
    slot?.compact,
    showExtraName,
  ]);

  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const touch = useRef(false);
  const held = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const cancelHold = () => clearTimeout(timer.current);
  // A retained, inactive Keymap tab must not leave a portal over another page.
  if (!touchDetails && anchor) setAnchor(null);
  useEffect(() => () => clearTimeout(timer.current), [touchDetails]);
  const openDetails = (button: HTMLButtonElement) => {
    held.current = true;
    setAnchor(button);
  };
  const closeDetails = () => setAnchor(null);
  const actions = (tapped: boolean) => (
    <div className="mt-2.5 flex gap-1.5 text-[11px] leading-4">
      {tapped && (
        <button
          type="button"
          className="flex flex-1 items-center justify-center gap-1 rounded-md bg-[var(--color-border)] min-h-9 px-1.5 text-[var(--color-text)] font-medium"
          onClick={() => {
            closeDetails();
            onClick();
          }}
        >
          <IconPencil size={14} />
          {t("Edit binding")}
        </button>
      )}
      {hall && (
        <button
          type="button"
          className="flex flex-1 items-center justify-center gap-1 rounded-md bg-[var(--color-electric)]/10 hover:bg-[var(--color-electric)]/20 px-1.5 py-1.5 text-[var(--color-electric)] font-medium"
          onClick={() => {
            closeDetails();
            hall.edit();
          }}
        >
          <IconAdjustmentsHorizontal size={14} />
          {t("Edit triggers")}
        </button>
      )}
    </div>
  );

  // Key content
  const keyContent = (
    <button
      ref={keyRef}
      type="button"
      className={`
        physical-key relative w-full h-full rounded-lg border cursor-pointer transition-all duration-150
        flex flex-col items-center justify-center p-1.5 overflow-hidden
        focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-electric)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--color-bg)]
        ${
          isHighlighted
            ? "bg-amber-400/20 border-amber-300 shadow-[0_0_14px_rgba(251,191,36,0.45)]"
            : isSelected
              ? "bg-[var(--color-electric)]/20 border-[var(--color-electric)] shadow-[0_0_10px_rgba(0,212,255,0.3)]"
              : isModified
                ? "bg-[var(--color-neon)]/10 border-[var(--color-neon)]/50 hover:border-[var(--color-neon)]"
                : isChangedFromDefault
                  ? "bg-[var(--color-surface)] border-[var(--color-electric)]/30" +
                    (hall
                      ? ""
                      : " hover:border-[var(--color-electric)]/60 hover:bg-[var(--color-electric)]/5")
                  : hall
                    ? "bg-[var(--color-surface)] border-[var(--color-border)]"
                    : "bg-[var(--color-surface)] border-[var(--color-border)] hover:border-[var(--color-electric)]/50 hover:bg-[var(--color-electric)]/5"
        }
      `}
      onPointerDown={(event) => {
        if (!touchDetails) return;
        cancelHold();
        held.current = false;
        touch.current =
          event.pointerType === "touch" || event.pointerType === "pen";
        const button = event.currentTarget;
        if (touch.current)
          timer.current = setTimeout(() => openDetails(button), 500);
      }}
      onPointerCancel={() => {
        cancelHold();
        touch.current = false;
        closeDetails();
      }}
      onPointerUp={cancelHold}
      onPointerLeave={cancelHold}
      onContextMenu={(event) => {
        if (touch.current) event.preventDefault();
      }}
      onClick={(event) => {
        cancelHold();
        if (touch.current && held.current) {
          event.preventDefault();
        } else onClick();
        touch.current = false;
      }}
      onKeyDown={() => {
        touch.current = false;
      }}
      data-hall={hall ? "" : undefined}
      aria-description={
        hall?.value.extra
          ? t("Extra behavior") + " · " + hall.extraName
          : undefined
      }
      aria-label={accessibleName}
      aria-current={isSelected ? "true" : undefined}
      style={
        level
          ? {
              backgroundImage: `linear-gradient(to top, ${fill} ${level}%, transparent ${level}%)`,
            }
          : undefined
      }
      data-key-position={keyPosition}
      data-binding-label={longDisplayName || displayName}
    >
      {combos.some((combo) => combo.showBadge) && (
        <span className="absolute top-0.5 left-1 flex items-center gap-0.5 text-[9px] leading-none text-[var(--color-electric)] pointer-events-none">
          {combos
            .filter((combo) => combo.showBadge)
            .map((combo) => (
              <span key={combo.index} className="flex items-center gap-px">
                <IconLink size={10} />
                {combo.badgeNumber}
              </span>
            ))}
        </span>
      )}
      {/* Display Name */}
      <span
        ref={labelRef}
        className={`
          w-full min-w-0
          font-medium text-center leading-tight break-words line-clamp-2
          ${
            isHighlighted
              ? "text-[var(--color-text)]"
              : isModified
                ? "text-[var(--color-neon)]"
                : "text-[var(--color-text)]"
          }
        `}
        style={{
          fontSize: `${fontSize}px`,
          marginBottom: slot && !slot.compact ? 9 : undefined,
        }}
        title={hall ? undefined : displayName}
      >
        <span
          ref={labelContentRef}
          className="inline-block align-middle [&_svg]:inline-block [&_svg]:align-middle"
        >
          {legend ? (
            <span className="inline-flex h-[1.9em] items-start gap-[0.42em] align-middle leading-none">
              <span className="font-semibold">{legend.primary}</span>
              <span className="self-end text-[0.9em] opacity-85">
                {legend.kana}
              </span>
            </span>
          ) : (
            iconReplace(displayName) || "—"
          )}
        </span>
      </span>

      {slot && hall?.value.extra && (
        <span
          aria-hidden="true"
          data-hall-extra=""
          className="pointer-events-none absolute flex items-center gap-0.5 text-[10px] leading-[11px] font-medium text-[var(--color-text-secondary)]"
          style={{
            left: slot.left,
            width: slot.width,
            top: slot.top ? 1 : undefined,
            bottom: slot.top ? undefined : 2,
            justifyContent: slot.top
              ? "flex-end"
              : slot.compact
                ? "flex-start"
                : "center",
          }}
        >
          <IconMagnet
            size={Math.min(slot.width, slot.compact ? 10 : 12)}
            stroke={2.3}
            className="shrink-0"
          />
          {showExtraName && (
            <span
              ref={extraLabel}
              className="min-w-0 overflow-hidden whitespace-nowrap"
            >
              {hall.extraName}
            </span>
          )}
        </span>
      )}

      {/* Modified indicator */}
      {isModified && (
        <div className="absolute top-1 right-1 w-2 h-2 rounded-full bg-[var(--color-neon)]" />
      )}

      {/* Changed-from-default indicator (modest, distinct corner + color from
          the modified dot above) */}
      {isChangedFromDefault && !isModified && (
        <div className="absolute top-1 left-1 w-1.5 h-1.5 rounded-full bg-[var(--color-electric)]/50" />
      )}

      {isHighlighted && (
        <div className="absolute inset-0 rounded-lg border-2 border-amber-200/70 pointer-events-none animate-pulse" />
      )}
    </button>
  );

  const details = (
    <div className="space-y-1.5 [overflow-wrap:anywhere]">
      {hall ? (
        <HallSummary
          value={hall.value}
          level={level}
          primaryName={longDisplayName || displayName}
          extraName={hall.extraName}
          contacts={contacts}
          stages={stages}
        />
      ) : (
        <>
          {/* Always show displayName */}
          <div>
            <span className="font-medium">
              {longDisplayName || displayName}
            </span>
          </div>
          {/* Show binding description only if different from displayName */}
          {bindingDescription &&
            bindingDescription !== displayName &&
            longDisplayName !== bindingDescription && (
              <div>
                <span className="text-[var(--color-text-muted)]">
                  {t("Binding")}:{" "}
                </span>
                <span>{bindingDescription}</span>
              </div>
            )}
        </>
      )}
      {combos.map((combo) => (
        <div key={combo.index}>
          <span className="text-[var(--color-text-muted)]">{t("Combo")}: </span>
          <span>
            {combo.name || `${t("Combo")} ${combo.index}`} · {combo.label}
          </span>
        </div>
      ))}
      {/* Original binding info when modified and still known */}
      {isModified && isOriginalKnown && originalDisplayName && (
        <div>
          <span className="text-[var(--color-text-muted)]">
            {t("Original")}:{" "}
          </span>
          <span>{originalDisplayName}</span>
        </div>
      )}
      {/* A lost original falls back to the default below. */}
      {isModified && !isOriginalKnown && (
        <div>
          <span className="text-[var(--color-text-muted)]">
            {t("Original")}:{" "}
          </span>
          <span>{t("Unknown")}</span>
        </div>
      )}
      {/* Show changed defaults and fallbacks for unknown originals. */}
      {((isChangedFromDefault && !isModified) ||
        (isModified && !isOriginalKnown)) &&
        defaultDisplayName && (
          <div>
            <span className="text-[var(--color-text-muted)]">
              {t("Default")}:{" "}
            </span>
            <span className="text-[var(--color-electric)]">
              {defaultDisplayName}
            </span>
          </div>
        )}
    </div>
  );
  const panel =
    "p-3 rounded-xl bg-[var(--color-surface-elevated)] border border-[var(--color-border)] text-xs text-[var(--color-text-secondary)] shadow-lg max-w-[min(20rem,calc(100vw-24px))] overflow-y-auto";
  // Always wrap with tooltip to show binding info
  return (
    <div
      className="physical-key-position absolute"
      style={style}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
    >
      <Tooltip.Provider delayDuration={200} disableHoverableContent={!hall}>
        <Tooltip.Root>
          <Tooltip.Trigger asChild>{keyContent}</Tooltip.Trigger>
          {!anchor && (
            <Tooltip.Portal>
              <Tooltip.Content
                className={
                  hall
                    ? panel +
                      " z-50 w-60 max-h-[var(--radix-tooltip-content-available-height)]"
                    : "px-3 py-2 rounded bg-[var(--color-surface-elevated)] border border-[var(--color-border)] text-xs text-[var(--color-text-secondary)] shadow-lg z-50 max-w-xs"
                }
                aria-label={
                  hall
                    ? [
                        longDisplayName || displayName,
                        hall.value.primary + "%",
                        hall.extraName,
                        hall.value.extra && hall.value.extra.threshold + "%",
                      ]
                        .filter(Boolean)
                        .join(" · ")
                    : undefined
                }
                collisionPadding={10}
                sideOffset={5}
              >
                {details}
                {hall && actions(false)}
                {!hall && (
                  <Tooltip.Arrow className="fill-[var(--color-surface-elevated)]" />
                )}
              </Tooltip.Content>
            </Tooltip.Portal>
          )}
        </Tooltip.Root>
      </Tooltip.Provider>

      {anchor && (
        <Popover.Root
          open
          onOpenChange={(open) => {
            if (!open) closeDetails();
          }}
        >
          <Popover.Anchor virtualRef={{ current: anchor }} />
          <Popover.Portal>
            <Popover.Content
              aria-label={accessibleName}
              className={
                panel +
                " w-72 z-[10001] max-h-[var(--radix-popover-content-available-height)]"
              }
              side="top"
              sideOffset={6}
              collisionPadding={12}
              onCloseAutoFocus={(event) => event.preventDefault()}
              onOpenAutoFocus={(event) => event.preventDefault()}
            >
              {details}
              {actions(true)}
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      )}

      {/* Keep reset actions as siblings of the main key button so the DOM
          never contains an invalid nested button. */}
      {isModified && isHovered && isOriginalKnown && (
        <button
          type="button"
          className="absolute bottom-1 right-1 p-0.5 rounded bg-[var(--color-surface)]/80 hover:bg-[var(--color-surface)] border border-[var(--color-border)]"
          onClick={onReset}
          title={t("Reset to original")}
          aria-label={t("Reset key position {{position}} to original", {
            position: keyPosition,
          })}
        >
          <IconRotateClockwise
            size={12}
            className="text-[var(--color-text-muted)]"
          />
        </button>
      )}
      {isModified && isHovered && !isOriginalKnown && onResetToDefault && (
        <button
          type="button"
          className="absolute bottom-1 right-1 p-0.5 rounded bg-[var(--color-surface)]/80 hover:bg-[var(--color-surface)] border border-[var(--color-border)]"
          onClick={onResetToDefault}
          title={t("Reset to default")}
          aria-label={t("Reset key position {{position}} to default", {
            position: keyPosition,
          })}
        >
          <IconHistory size={12} className="text-[var(--color-electric)]" />
        </button>
      )}
      {isChangedFromDefault && !isModified && isHovered && onResetToDefault && (
        <button
          type="button"
          className="absolute bottom-1 right-1 p-0.5 rounded bg-[var(--color-surface)]/80 hover:bg-[var(--color-surface)] border border-[var(--color-border)]"
          onClick={onResetToDefault}
          title={t("Reset to default")}
          aria-label={t("Reset key position {{position}} to default", {
            position: keyPosition,
          })}
        >
          <IconHistory size={12} className="text-[var(--color-electric)]" />
        </button>
      )}
    </div>
  );
}

const isWindows = navigator.userAgent.includes("Windows");
const IconComponents = {
  IconCommand: isWindows ? IconBrandWindows : IconCommand,
  IconControl: IconChevronUp,
  IconShift: IconArrowBigUp,
  IconAlt: IconOption,
  IconSpace: IconSpace,
};
const IconMap: Record<keyof typeof IconComponents, string[]> = {
  IconCommand: ["LGui", "RGui"],
  IconControl: ["LCtrl", "RCtrl"],
  IconShift: ["LShift", "RShift"],
  IconAlt: ["LAlt", "RAlt"],
  IconSpace: ["Space"],
};
const TermToIcon: Record<string, keyof typeof IconComponents> = Object.entries(
  IconMap,
).reduce((acc: Record<string, keyof typeof IconComponents>, [icon, terms]) => {
  terms.forEach((term) => {
    acc[term] = icon as keyof typeof IconComponents;
  });
  return acc;
}, {});

function iconReplace(str: string): React.ReactNode {
  const splits = str.split(" ");
  return (
    <>
      {splits
        .map((sub) => {
          if (TermToIcon[sub]) {
            const IconComponent = IconComponents[TermToIcon[sub]];

            return (
              <IconComponent
                key={sub}
                width={splits.length > 1 ? "1em" : "1.5em"}
              />
            );
          }
          return sub;
        })
        .reduce(
          (acc, val) => {
            if (
              acc.length > 0 &&
              typeof val === "string" &&
              typeof acc[acc.length - 1] === "string"
            ) {
              acc[acc.length - 1] += " " + val;
            } else {
              acc.push(val);
            }
            return acc;
          },
          [] as (string | React.ReactNode)[],
        )}
    </>
  );
}

const stageColors = [
  { accent: "#38bdf8", fill: "rgba(56,189,248,.38)" },
  { accent: "#10b981", fill: "rgba(16,185,129,.48)" },
  { accent: "#f97316", fill: "rgba(249,115,22,.54)" },
];

function HallSummary({
  value,
  level,
  primaryName,
  extraName,
  stages,
  contacts,
}: {
  contacts: number;
  value: Thresholds;
  level: number;
  primaryName: string;
  extraName?: string;
  stages: number;
}) {
  const { t } = useLanguage();
  const rows = [
    {
      bit: 1,
      name: primaryName,
      label: t("Primary trigger"),
      threshold: value.primary,
    },
  ];
  if (value.extra)
    rows.push({
      bit: 2,
      name: extraName || "#" + value.extra.behaviorId,
      label: t("Extra trigger"),
      threshold: value.extra.threshold,
    });
  rows.sort((a, b) => a.threshold - b.threshold);
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between font-medium">
        {t("Key travel")}
        <strong className="text-sm tabular-nums text-[var(--color-text)]">
          {level}%
        </strong>
      </div>
      <div
        aria-hidden="true"
        className="relative h-1.5 rounded-full bg-[var(--color-border)]"
      >
        <div
          className="h-full rounded-full"
          style={{
            width: level + "%",
            backgroundColor: stageColors[stages].accent,
          }}
        />
        {rows.map((row, i) => (
          <span
            key={row.label}
            className="absolute -top-0.5 h-2.5 w-0.5 -translate-x-1/2 rounded-full ring-1 ring-[var(--color-surface-elevated)]"
            style={{
              left: row.threshold + "%",
              backgroundColor: stageColors[i + 1].accent,
            }}
          />
        ))}
      </div>
      {rows.map((row, i) => (
        <div key={row.label} className="flex gap-2 items-center">
          <span
            aria-hidden="true"
            className="size-2 shrink-0 rounded-full border-2"
            style={{
              borderColor: stageColors[i + 1].accent,
              backgroundColor:
                contacts & row.bit ? stageColors[i + 1].accent : "transparent",
            }}
          />
          <span>
            {row.label}
            {contacts & row.bit ? " ✓" : ""}
          </span>
          <strong className="flex-1 text-right text-[var(--color-text)]">
            {row.name}
          </strong>
          <span className="w-9 text-right tabular-nums">{row.threshold}%</span>
        </div>
      ))}
    </div>
  );
}
