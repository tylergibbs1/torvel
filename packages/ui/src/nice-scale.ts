// A chart axis with round ends, shared by the app's Results cards and the landing page's copy
// of them, so both draw the same ticks for the same numbers.

/** A KPI's axis: round ends that are also its first and last tick, and the decimals to print. */
export interface NiceScale {
  readonly lo: number;
  readonly hi: number;
  readonly ticks: readonly number[];
  readonly decimals: number;
}

/** The smallest 1, 2 or 5 × 10ⁿ at least `rough`. */
function niceStep(rough: number): number {
  const p = 10 ** Math.floor(Math.log10(rough));
  const m = rough / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
}

/**
 * Round axis ends around [min, max] with three or four steps between them, so the ticks sit on
 * the plot's edges and the middle: 10.2…15.0 becomes 10, 12, 14, 16. `floor` keeps a quantity
 * that cannot go negative from an axis below zero.
 */
export function niceScale(min: number, max: number, floor = Number.NEGATIVE_INFINITY): NiceScale {
  if (!Number.isFinite(min) || !Number.isFinite(max))
    return { lo: 0, hi: 1, ticks: [0, 1], decimals: 0 };
  const span = max - min || Math.abs(max) * 0.1 || 1;
  const step = niceStep(span / 3);
  const lo = Math.max(floor, Math.floor(min / step) * step);
  const hi = Math.ceil(max / step) * step;
  const count = Math.round((hi - lo) / step);
  const decimals = Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
  const ticks = Array.from({ length: count + 1 }, (_, i) =>
    Number((lo + i * step).toFixed(decimals)),
  );
  return { lo, hi, ticks, decimals };
}
