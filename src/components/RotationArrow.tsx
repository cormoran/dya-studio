import { IconRotate, IconRotateClockwise } from "@tabler/icons-react";

// Each inline SVG fills an upper quadrant, with the encoder axis at (0, 50).
// Mirror the same arc and arrowhead for counter-clockwise rotation.
export function RotationArrow({
  clockwise,
  inline = false,
}: {
  clockwise: boolean;
  inline?: boolean;
}) {
  if (!inline) {
    const Icon = clockwise ? IconRotateClockwise : IconRotate;
    return (
      <Icon
        size={16}
        aria-hidden="true"
        className="shrink-0 text-[var(--color-electric)]"
      />
    );
  }
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 50 50"
      className={`text-[var(--color-electric)] w-full aspect-square overflow-visible ${clockwise ? "" : "-scale-x-100"}`}
    >
      <g transform="translate(0 4) scale(0.92)">
        <path
          d="M0 0 A50 50 0 0 1 50 50"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.7"
          strokeLinecap="round"
          strokeDasharray="40 80"
          strokeDashoffset="-18"
        />
        {/* A 10-unit chord on the same circle, centred at 70 degrees. */}
        <path
          d="M-5 -5.25 L5 0.25 L-5 5.75 Z"
          transform="rotate(70 0 50)"
          fill="currentColor"
        />
      </g>
    </svg>
  );
}
