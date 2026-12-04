import { type NiceScale, niceScale } from "@torvel/ui";
import type { KpiDefinition } from "../../data/types.ts";
import { intervalDecimals } from "../../lib/quantity.ts";
import type { KpiRow } from "./reading.ts";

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
