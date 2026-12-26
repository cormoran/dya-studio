// Each inline SVG occupies one upper quadrant. The arc is centred on the
// encoder axis (0, 50) and mirrored across that axis for counter-clockwise.
export function RotationArrow({
  clockwise,
  inline = false,
}: {
  clockwise: boolean;
  inline?: boolean;
}) {
  return (
    <svg
      aria-hidden="true"
      viewBox={inline ? "0 0 50 50" : "0 8 46 38"}
      fill="none"
      stroke="currentColor"
      strokeWidth={inline ? 3.5 : 4}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`text-[var(--color-electric)] ${inline ? "w-full aspect-square" : "w-6 h-5"} ${clockwise ? "" : "-scale-x-100"}`}
    >
      <path d="M6 14.504 A36 36 0 0 1 34 38.168 M24 33 L34 38.168 L38.6 27.9" />
    </svg>
  );
}
