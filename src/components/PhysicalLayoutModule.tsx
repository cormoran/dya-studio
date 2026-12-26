/**
 * PhysicalLayoutModule Component
 *
 * Renders a non-key physical module from the physical layouts subsystem.
 */
import { BindingPreviewTooltip } from "./BindingPreviewTooltip";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import {
  ModulePreviewContext,
  type EncoderPreview,
  type ProcessorTarget,
} from "../contexts/ModulePreviewContext";
import {
  useRuntimeInputProcessor,
  RUNTIME_INPUT_PROCESSOR_SUBSYSTEM_IDENTIFIER,
} from "../hooks/useRuntimeInputProcessor";
import {
  IconCircleDot,
  IconDeviceDesktop,
  IconRectangle,
  IconHelp,
} from "@tabler/icons-react";
import type { Layer } from "../hooks/useKeymap";
import { hasLayer } from "./macroCombo/comboUtils";
import type { PhysicalLayoutModulePresentation } from "../hooks/usePhysicalLayoutModules";
import { RotationArrow } from "./RotationArrow";
import { useLanguage } from "../hooks/useLanguage";

const BASE_UNIT_SIZE = 54;
const INLINE_ENCODER_SIZE = 80;

interface PhysicalLayoutModuleProps {
  module: PhysicalLayoutModulePresentation;
  layer: Pick<Layer, "id" | "name">;
  scale?: number;
}

const moduleIcon = {
  trackball: IconCircleDot,
  "rotary-encoder": IconHelp,
  "touch-pad": IconRectangle,
  "custom-module": IconDeviceDesktop,
};

export function PhysicalLayoutModule({
  module,
  layer,
  scale = 1.0,
}: PhysicalLayoutModuleProps) {
  const { t } = useLanguage();
  const style = useMemo(() => {
    const unitSize = BASE_UNIT_SIZE * scale;
    const width = (module.attrs.width / 100) * unitSize;
    const height = (module.attrs.height / 100) * unitSize;
    const x = (module.attrs.x / 100) * unitSize;
    const y = (module.attrs.y / 100) * unitSize;
    const rotation = module.attrs.r / 100;
    const rotationCenterX = (module.attrs.rx / 100) * unitSize;
    const rotationCenterY = (module.attrs.ry / 100) * unitSize;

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
  }, [module.attrs, scale]);

  const fontSize = useMemo(() => {
    const scaledSize = 11 * scale;
    return Math.max(8, Math.min(13, scaledSize));
  }, [scale]);

  const Icon = moduleIcon[module.kind];
  const isRound =
    module.kind === "trackball" || module.kind === "rotary-encoder";
  const title = module.enabled
    ? module.displayName
    : `${module.displayName} (${t("disabled")})`;

  const { encoder, openProcessor, loadingSensors } =
    useContext(ModulePreviewContext);
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const rotary = module.kind === "rotary-encoder";
  const binding =
    rotary && module.enabled && module.sensorIndex !== undefined
      ? encoder(module.sensorIndex)
      : undefined;
  const diameter =
    (Math.min(module.attrs.width, module.attrs.height) *
      BASE_UNIT_SIZE *
      scale) /
    100;
  const inline = binding && diameter >= INLINE_ENCODER_SIZE;
  const frame = `physical-layout-module absolute border pointer-events-auto flex flex-col items-center justify-center gap-1
    ${module.enabled ? "bg-[var(--color-surface)] border-[var(--color-border)] text-[var(--color-text)]" : "bg-[var(--color-surface)]/70 border-dashed border-[var(--color-text-muted)]/40 text-[var(--color-text-muted)] opacity-70"}
    ${isRound ? "rounded-full" : "rounded-lg"}`;

  if (inline)
    return (
      <div
        className={frame}
        style={style}
        role="group"
        aria-label={binding.label}
      >
        <span
          aria-hidden="true"
          className="absolute pointer-events-none top-[34%] -translate-y-1/2 w-[72%] text-center leading-[1.1] font-medium break-words line-clamp-2"
          style={{ fontSize: Math.min(11, diameter * 0.12) }}
        >
          {binding.name}
        </span>
        <Directions binding={binding} inline />
      </div>
    );

  const leave = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setOpen(false), 250);
  };
  const links = module.links.filter(
    (link) =>
      link.subsystemIdentifier ===
        RUNTIME_INPUT_PROCESSOR_SUBSYSTEM_IDENTIFIER && link.deviceIdentifier,
  );
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          className={
            frame +
            " cursor-pointer hover:border-[var(--color-electric)]" +
            (binding ? " overflow-visible" : " overflow-hidden")
          }
          style={style}
          aria-label={title}
          onPointerEnter={(event) => {
            if (event.pointerType === "mouse") {
              clearTimeout(timer.current);
              setOpen(true);
            }
          }}
          onPointerLeave={(event) => {
            if (event.pointerType === "mouse") leave();
          }}
          onClick={(event) => {
            if (event.detail && open) event.preventDefault();
          }}
        >
          {binding ? (
            <>
              <span
                aria-hidden="true"
                className="absolute -inset-[0.5px] grid grid-cols-2"
              >
                <RotationArrow clockwise={false} inline />
                <RotationArrow clockwise inline />
              </span>
              <span
                className="w-[84%] text-center font-medium leading-[1.1] break-words line-clamp-2"
                style={{ fontSize: Math.max(6, Math.min(11, diameter * 0.18)) }}
              >
                {binding.name}
              </span>
            </>
          ) : (
            <Icon size={Math.max(14, Math.min(20, 16 * scale))} />
          )}
          {!rotary && (
            <span
              className="font-medium text-center leading-tight line-clamp-2 break-words"
              style={{ fontSize }}
            >
              {module.label}
            </span>
          )}
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          aria-label={title}
          sideOffset={5}
          collisionPadding={8}
          onOpenAutoFocus={(event) => {
            if (document.activeElement?.matches(":focus-visible") !== true)
              event.preventDefault();
          }}
          onCloseAutoFocus={(event) => event.preventDefault()}
          onPointerEnter={() => clearTimeout(timer.current)}
          onPointerLeave={(event) => {
            if (event.pointerType === "mouse") leave();
          }}
          className="space-y-2 px-3 py-2 rounded-lg bg-[var(--color-surface-elevated)] border border-[var(--color-border)] text-xs text-[var(--color-text)] shadow-lg z-50 max-w-[min(20rem,calc(100vw-16px))] break-words"
        >
          <div className="font-medium">{binding?.label ?? title}</div>
          {binding ? (
            <Directions binding={binding} close={() => setOpen(false)} />
          ) : rotary ? (
            module.enabled && (
              <p>
                {loadingSensors
                  ? t("Loading sensors...")
                  : t("No matching sensor for this encoder.")}
              </p>
            )
          ) : module.kind === "trackball" &&
            module.enabled &&
            links.length > 0 &&
            openProcessor ? (
            <ProcessorLinks
              layer={layer}
              names={links.map((link) => link.deviceIdentifier)}
              select={(target) => {
                setOpen(false);
                openProcessor(target);
              }}
            />
          ) : (
            <>
              <div>
                {t("Type")}: {module.label}
              </div>
              {module.links.length > 0 && (
                <div className="text-[var(--color-text-muted)]">
                  {t("Links")}:{" "}
                  {module.links
                    .map(
                      (link) =>
                        `${link.deviceIdentifier} (${link.subsystemIdentifier})`,
                    )
                    .join(", ")}
                </div>
              )}
              {module.kind === "trackball" && module.enabled && (
                <p>{t("No matching trackball processor.")}</p>
              )}
            </>
          )}
          <Popover.Arrow className="fill-[var(--color-surface-elevated)]" />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function Directions({
  binding,
  inline = false,
  close,
}: {
  binding: EncoderPreview;
  inline?: boolean;
  close?: () => void;
}) {
  const { t } = useLanguage();
  return (
    <div
      className={
        inline
          ? "absolute -inset-[0.5px] grid grid-cols-2"
          : "grid grid-cols-2 gap-2"
      }
    >
      {(["counterClockwise", "clockwise"] as const).map((direction) => {
        const clockwise = direction === "clockwise";
        const label = t(clockwise ? "Clockwise" : "Counter-clockwise");
        const value = clockwise ? binding.cw : binding.ccw;
        const button = (
          <button
            key={direction}
            type="button"
            aria-label={`${binding.label} · ${label}: ${value}`}
            onClick={() => {
              close?.();
              binding.edit(direction);
            }}
            className={`group min-w-0 flex flex-col items-center rounded-md cursor-pointer ${inline ? "gap-1" : "py-1"}`}
          >
            {inline ? (
              <RotationArrow clockwise={clockwise} inline />
            ) : (
              <span className="mb-1 flex items-center gap-1">
                <RotationArrow clockwise={clockwise} />
                {label}
              </span>
            )}
            <span
              className={`encoder-binding-trigger font-medium rounded-md border border-[var(--color-border)] group-hover:border-[var(--color-electric)] bg-[var(--color-surface-elevated)] group-hover:text-[var(--color-electric)] ${inline ? `w-full truncate text-xs leading-7 px-0.5 shadow-sm ${clockwise ? "translate-x-[3px]" : "-translate-x-[3px]"}` : "w-full break-words p-2"}`}
            >
              {value}
            </span>
          </button>
        );
        return inline ? (
          <BindingPreviewTooltip
            key={direction}
            context={`${binding.name} · ${label}`}
            value={value}
          >
            {button}
          </BindingPreviewTooltip>
        ) : (
          button
        );
      })}
    </div>
  );
}

function ProcessorLinks({
  layer,
  names,
  select,
}: {
  layer: PhysicalLayoutModuleProps["layer"];
  names: string[];
  select: (target: ProcessorTarget) => void;
}) {
  const { t } = useLanguage();
  const { isAvailable, loadProcessors, processors, isLoading } =
    useRuntimeInputProcessor(false, { unlockGate: false });
  useEffect(() => {
    if (isAvailable) void loadProcessors();
  }, [isAvailable, loadProcessors]);
  const matches = [...new Set(names)].flatMap((name) => {
    const found = processors.filter((p) => p.name === name);
    return found.length === 1 ? found : [];
  });
  if (isLoading || !matches.length)
    return (
      <p>
        {isLoading ? t("Loading...") : t("No matching trackball processor.")}
      </p>
    );
  const active = matches.filter(
    (p) => p.activeLayers === 0 || hasLayer(p.activeLayers, layer.id),
  );
  const others = matches.filter((p) => !active.includes(p));
  const groups = [
    {
      label: t("Active on layer {{layer}}", { layer: layer.name || layer.id }),
      items: active,
      current: true,
    },
    { label: t("Active on other layers"), items: others, current: false },
  ];
  return (
    <div className="space-y-2">
      {groups.map(
        ({ label, items, current }) =>
          items.length > 0 && (
            <div key={label} role="group" aria-label={label}>
              <div className="mb-1 text-[11px] leading-4 text-[var(--color-text-muted)]">
                {label}
              </div>
              <div className="flex flex-wrap gap-1">
                {items.map(({ id, name }) => (
                  <button
                    key={id}
                    type="button"
                    className={`min-w-0 cursor-pointer rounded-md border px-2 py-1 text-[11px] leading-4 font-medium hover:border-[var(--color-electric)] ${current ? "border-[var(--color-electric)]/40 bg-[var(--color-electric)]/10" : "border-[var(--color-border)] bg-[var(--color-surface)]"}`}
                    aria-label={`${t("Trackball")} → ${name}`}
                    onClick={() => select({ id, name })}
                  >
                    {name}
                  </button>
                ))}
              </div>
            </div>
          ),
      )}
    </div>
  );
}
