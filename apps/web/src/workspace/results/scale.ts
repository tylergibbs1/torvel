import type { KpiDefinition } from "../../data/types.ts";
import { intervalDecimals } from "../../lib/quantity.ts";
import type { KpiRow } from "./reading.ts";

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

/** The scale for one KPI's rows: every scenario's 95% interval fits inside it. */
export function kpiScale(rows: readonly KpiRow[], kpi: KpiDefinition): NiceScale {
  const ends = rows.flatMap((r) =>
    Number.isFinite(r.mean) ? [r.mean - (r.half ?? 0), r.mean + (r.half ?? 0)] : [],
  );
  return niceScale(
    Math.min(...ends),
    Math.max(...ends),
    kpi.domain === "nonNegative" ? 0 : Number.NEGATIVE_INFINITY,
  );
}

/**
 * One precision for every number of a KPI, means and changes alike: enough decimals that the
 * narrowest interval shows its first significant digit, so 10.72 never sits above 14.3.
 */
export function kpiDecimals(rows: readonly KpiRow[], kpi: KpiDefinition): number {
  const halves = rows.flatMap((r) => [r.half, r.change?.difference.half ?? null]);
  return Math.max(kpi.decimals, ...halves.map((h) => intervalDecimals(h, kpi.decimals)));
}
