import { cx } from "./cx.ts";
import { drawingFor, GRID, LOCKUP, MARK, WORDMARK } from "./logo-geometry.ts";

/** Heights in CSS px. 16 is the minimum (DESIGN.md "Logo"), so smaller sizes do not type-check. */
export type LogoSize = 16 | 20 | 24 | 32 | 40 | 48 | 64 | 96 | 128;

export interface LogoProps {
  /** `mark` alone, or `lockup` (mark and the "torvel" wordmark). */
  kind?: "mark" | "lockup";
  /** `accent`: the outlined module in violet. `mono`: everything in the text colour. */
  tone?: "accent" | "mono";
  /** Height in CSS px. 20 and below draw the merged small mark. */
  size: LogoSize;
  /** Accessible name, usually the product name. */
  label: string;
  className?: string;
}

/** The Torvel mark or lockup in currentColor, with the size-appropriate drawing. */
export function Logo({ kind = "mark", tone = "accent", size, label, className }: LogoProps) {
  const mark = MARK[drawingFor(size)];
  const width = kind === "lockup" ? LOCKUP.width : GRID;
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${width} ${GRID}`}
      width={(size * width) / GRID}
      height={size}
      className={cx("shrink-0", className)}
      data-drawing={drawingFor(size)}
      data-brand-mark=""
    >
      <path d={mark.built} fill="currentColor" />
      <path
        d={mark.open}
        fill={tone === "accent" ? "var(--accent)" : "currentColor"}
        fillRule="evenodd"
      />
      {kind === "lockup" && (
        <g transform={`translate(${GRID + LOCKUP.gap} ${LOCKUP.baseline})`}>
          {WORDMARK.paths.map((d) => (
            <path
              key={d}
              d={d}
              fill="none"
              stroke="currentColor"
              strokeWidth={WORDMARK.strokeWidth}
            />
          ))}
          <rect
            x={WORDMARK.dot.x}
            y={WORDMARK.dot.y}
            width={WORDMARK.dot.size}
            height={WORDMARK.dot.size}
            fill="currentColor"
          />
        </g>
      )}
    </svg>
  );
}
