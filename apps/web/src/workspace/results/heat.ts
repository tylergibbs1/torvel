import { cellTint, sampleRamp, verdictRampPosition } from "@torvel/ui";
import type { ExperimentResults, KpiDefinition } from "../../data/types.ts";
import { type Comparison, type JudgedDifference, judgeKpi } from "../../lib/stats.ts";
import type { Grid, GridTile } from "../experiments/grid.ts";

/**
 * The diverging-ramp colour for one comparison cell, or null for an untinted cell. Only a
 * verdict that is significant within its Holm family is tinted: a baseline row, a KPI without an
 * objective (no side is "better") and a comparison Holm does not reject all stay neutral.
 */
export function comparisonHeat(c: Comparison | null, largest: number): string | null {
  if (c === null || c.kind !== "verdict" || c.verdict === "unclear") return null;
  const strength = largest > 0 ? Math.abs(c.difference.mean) / largest : 1;
  return sampleRamp("diverging", verdictRampPosition(c.verdict, strength));
}

/**
 * How a sweep tile is painted. Only a judged, significant comparison reaches the ramp; the
 * baseline is marked, an infeasible arm hatched and a point no scenario ran left empty.
 */
export type TileFill =
  | { readonly kind: "ramp"; readonly colour: string }
  | { readonly kind: "neutral" }
  | { readonly kind: "baseline" }
  | { readonly kind: "hatch" }
  | { readonly kind: "empty" };

export function tileFill(tile: GridTile, largest: number): TileFill {
  switch (tile.kind) {
    case "baseline":
      return { kind: "baseline" };
    case "infeasible":
      return { kind: "hatch" };
    case "notRun":
      return { kind: "empty" };
    case "candidate": {
      const colour = comparisonHeat(tile.comparison, largest);
      return colour === null ? { kind: "neutral" } : { kind: "ramp", colour };
    }
  }
}

/** The largest judged |difference| among the grid's candidate tiles, for scaling strength. */
export function gridLargest(grid: Grid): number {
  return largestJudged(
    grid.tiles.flat().flatMap((t) => (t.kind === "candidate" ? [t.comparison] : [])),
  );
}

/**
 * Every candidate's comparison on `kpi`, judged as one Holm family, in scenario order (baseline
 * excluded). The table, the KPI strip, the sweep heatmap and the headline all read these.
 */
export function comparisons(results: ExperimentResults, kpi: KpiDefinition): Comparison[] {
  const [base, ...cands] = results.scenarios;
  if (!base) return [];
  return judgeKpi(
    kpi,
    base.values[kpi.key],
    cands.map((s) => s.values[kpi.key]),
  );
}

/** The comparison of `scenario` on `kpi`; null for the baseline. */
export function comparisonOf(
  results: ExperimentResults,
  kpi: KpiDefinition,
  scenario: string,
): Comparison | null {
  const i = results.scenarios.findIndex((s) => s.scenario === scenario);
  return i < 1 ? null : (comparisons(results, kpi)[i - 1] ?? null);
}

/** The largest |mean difference| among the comparisons that would be tinted, for scaling. */
export function largestJudged(cs: readonly Comparison[]): number {
  return cs.reduce(
    (m, c) =>
      c.kind === "verdict" && c.verdict !== "unclear"
        ? Math.max(m, Math.abs(c.difference.mean))
        : m,
    0,
  );
}

/** True when at least one comparison cell in the results is tinted, so a legend is due. */
export function anyHeat(results: ExperimentResults): boolean {
  return results.kpis.some((k) => largestJudged(comparisons(results, k)) > 0);
}

export interface LargestDifference {
  kpi: KpiDefinition;
  scenario: string;
  difference: JudgedDifference & { judged: NonNullable<JudgedDifference["judged"]> };
}

/**
 * The headline when the experiment has no objective: the paired difference furthest from zero
 * relative to its baseline mean, among those significant within their KPI's Holm family. Null
 * when none is.
 */
export function largestDifference(results: ExperimentResults): LargestDifference | null {
  const [base, ...cands] = results.scenarios;
  if (!base) return null;
  let best: (LargestDifference & { score: number }) | null = null;
  for (const kpi of results.kpis) {
    const scale = Math.abs(mean(base.values[kpi.key])) || 1;
    comparisons(results, kpi).forEach(({ difference: d }, i) => {
      const s = cands[i];
      if (!s || !d.judged?.significant) return;
      const score = Math.abs(d.mean) / scale;
      if (!best || score > best.score)
        best = { kpi, scenario: s.scenario, difference: { ...d, judged: d.judged }, score };
    });
  }
  if (!best) return null;
  const { kpi, scenario, difference } = best as LargestDifference;
  return { kpi, scenario, difference };
}

const mean = (v: readonly number[]) => (v.length ? v.reduce((s, x) => s + x, 0) / v.length : 0);

/**
 * Legend for one side of the tinted Δ cells, weakest to strongest, as the table paints them:
 * verdictRampPosition never lands in the middle third, so the neutral grey is not shown.
 */
export function verdictLegendGradient(side: "better" | "worse"): string {
  const stops = [0, 0.5, 1].map((k) =>
    cellTint(sampleRamp("diverging", verdictRampPosition(side, k))),
  );
  return `linear-gradient(to ${side === "better" ? "left" : "right"}, ${stops.join(", ")})`;
}

/** The full-strength colour of a judged side, for legend swatches. */
export const verdictSwatch = (side: "better" | "worse"): string =>
  sampleRamp("diverging", verdictRampPosition(side, 1));
