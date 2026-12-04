import { cx } from "./cx.ts";

/** Neutral by default; state tones for a block-state meter. Violet is never a meter fill (DESIGN.md). */
export type MeterTone = "busy" | "blocked" | "starved" | "down" | "neutral";

const fill: Record<MeterTone, string> = {
  busy: "bg-busy",
  blocked: "bg-blocked",
  starved: "bg-starved",
  down: "bg-down",
  neutral: "bg-fg",
};

/** Number of lit segments for a fraction. Partially reached segments stay dark. */
export function litSegments(value: number, segments: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(segments, Math.floor(value * segments + 1e-9)));
}

/** Segmented tick bar (instrument-style progress). `value` is a fraction 0…1. */
export function Meter({
  value,
  segments = 24,
  tone = "neutral",
  label,
  className,
  height = 8,
}: {
  value: number;
  segments?: number;
  tone?: MeterTone;
  label: string;
  className?: string;
  height?: number;
}) {
  const lit = litSegments(value, segments);
  return (
    // biome-ignore lint/a11y/useSemanticElements: segmented instrument look; <meter> cannot be styled per segment
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(Math.max(0, Math.min(1, value)) * 100)}
      className={cx("flex items-stretch gap-0.5", className)}
      style={{ height }}
    >
      {Array.from({ length: segments }, (_, i) => (
        <span
          // biome-ignore lint/suspicious/noArrayIndexKey: segments are positional
          key={i}
          className={cx(
            "min-w-0.5 flex-1 rounded-meter transition-colors duration-150",
            i < lit ? fill[tone] : "bg-surface-3",
          )}
        />
      ))}
    </div>
  );
}
