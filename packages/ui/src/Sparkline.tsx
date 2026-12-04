import { cx } from "./cx.ts";

/** A configured limit: the line takes the warning colour only while the latest value breaks it. */
export interface SparklineLimit {
  value: number;
  /** "max": breaking means going above; "min": going below. */
  kind: "max" | "min";
}

const W = 100;
const H = 24;

/**
 * Polyline points for `values` in a W×H box: x evenly spaced, y scaled to the values' own range
 * (a flat series sits mid-height). Non-finite values are skipped. Pure, for tests.
 */
export function sparklinePoints(values: readonly number[]): string {
  const ys = values.filter(Number.isFinite);
  if (ys.length < 2) return "";
  const lo = Math.min(...ys);
  const hi = Math.max(...ys);
  const span = hi - lo;
  const step = W / (ys.length - 1);
  return ys
    .map((v, i) => {
      const y = span === 0 ? H / 2 : H - ((v - lo) / span) * H;
      return `${round(i * step)},${round(y)}`;
    })
    .join(" ");
}

const round = (n: number) => Math.round(n * 100) / 100;

/** True when the latest finite value breaks the limit. */
export function breaksLimit(values: readonly number[], limit: SparklineLimit | undefined): boolean {
  if (!limit) return false;
  const last = values.findLast(Number.isFinite);
  if (last === undefined) return false;
  return limit.kind === "max" ? last > limit.value : last < limit.value;
}

/**
 * A tiny trend line of one KPI over sim time. Monochrome by default (it inherits the text
 * colour); the warning colour appears only while a configured limit is broken (DESIGN.md
 * "one signal colour that only appears when something needs your eye").
 */
export function Sparkline({
  values,
  label,
  limit,
  className,
}: {
  values: readonly number[];
  /** Accessible name, e.g. "Throughput trend". */
  label: string;
  limit?: SparklineLimit;
  className?: string;
}) {
  const points = sparklinePoints(values);
  const broken = breaksLimit(values, limit);
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      className={cx(
        "h-4 w-16 shrink-0 overflow-visible",
        broken ? "text-warning" : "text-muted-foreground",
        className,
      )}
    >
      {points && (
        <polyline
          points={points}
          fill="none"
          stroke="currentColor"
          strokeWidth={1.25}
          strokeLinejoin="round"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
      )}
    </svg>
  );
}
