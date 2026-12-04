import { mser } from "@torvel/experiments/analysis";
import type { ScenarioResult } from "../../data/types.ts";

/**
 * Whether the run had settled when measurement began: MSER-5 (White 1997) on the baseline's WIP,
 * averaged across replications, over the measured window (after the experiment's warm-up).
 * `extend` means MSER would also drop the first `hours` of the measured window; a cut of at most a
 * tenth of the window is reported as settled. `unsettled` means the suggested cut falls in the
 * second half, so the run is too short to say.
 */
export type WarmupCheck =
  | { readonly kind: "settled" }
  | { readonly kind: "extend"; readonly hours: number }
  | { readonly kind: "unsettled" };

/** Fewer buckets than this say nothing about a trend. */
const MIN_BUCKETS = 8;

export function warmupCheck(scenario: ScenarioResult | undefined): WarmupCheck | null {
  const series = scenario?.wipSeries ?? [];
  if (series.length < MIN_BUCKETS) return null;
  const cut = mser(
    series.map((p) => p.mean),
    series.length >= 40 ? 5 : 1,
  );
  if (cut === null) return null;
  if (!cut.reliable) return { kind: "unsettled" };
  if (cut.truncate <= series.length / 10) return { kind: "settled" };
  const first = series[0] as { t: number };
  const width = (series[1] as { t: number }).t - first.t || 0;
  return { kind: "extend", hours: cut.truncate * width };
}
