import type { Kpi, KpiSamples } from "./kpis.ts";
import {
  beyondMarginP,
  holmAdjust,
  ksTwoSample,
  replicationsForEquivalence,
  type Summary,
  summarize,
  tostP as tostOf,
  welch,
  welchInterval,
} from "./stats.ts";

/** Family-wise error rate per model and per test family (Holm-corrected). */
export const ALPHA = 0.05;

export type Verdict =
  | { readonly kind: "PASS" }
  | { readonly kind: "FAIL"; readonly because: readonly ("mean" | "distribution")[] }
  | {
      readonly kind: "INCONCLUSIVE";
      /** Replications per simulator for TOST to pass with 80% power; null if the gap is at or past the margin. */
      readonly replicationsNeeded: number | null;
    };

export interface KpiComparison {
  readonly kpi: Kpi;
  readonly ciw: Summary;
  readonly torvel: Summary;
  /** Torvel minus Ciw, relative to the Ciw mean. */
  readonly relDiff: number;
  readonly relCi95: readonly [number, number];
  /** Holm-adjusted p-values within the model. */
  readonly tostP: number;
  readonly beyondP: number;
  readonly ks: { readonly d: number; readonly p: number };
  readonly verdict: Verdict;
}

/**
 * Compares per-replication KPI samples. Three Holm-corrected families at
 * `ALPHA`: TOST equivalence (PASS needs it), |diff| > margin and KS (either
 * one rejecting is a FAIL). Anything else is INCONCLUSIVE.
 */
export function compareModel(
  kpis: readonly Kpi[],
  ciw: KpiSamples,
  torvel: KpiSamples,
): KpiComparison[] {
  const rows = kpis.map((kpi) => {
    const c = ciw[kpi.id];
    const u = torvel[kpi.id];
    if (c === undefined || u === undefined) throw new Error(`missing samples for KPI ${kpi.id}`);
    const cs = summarize(c);
    const us = summarize(u);
    const w = welch(us, cs);
    const scale = Math.abs(cs.mean);
    if (!(scale > 0)) throw new Error(`KPI ${kpi.id}: Ciw mean is 0, relative margin undefined`);
    const margin = kpi.margin * scale;
    const [lo, hi] = welchInterval(w, 0.95);
    return {
      kpi,
      ciw: cs,
      torvel: us,
      margin,
      relDiff: w.diff / scale,
      relCi95: [lo / scale, hi / scale] as const,
      tostP: tostOf(w, margin),
      beyondP: beyondMarginP(w, margin),
      ks: ksTwoSample(u, c),
    };
  });
  const tostAdj = holmAdjust(rows.map((r) => r.tostP));
  const beyondAdj = holmAdjust(rows.map((r) => r.beyondP));
  const ksAdj = holmAdjust(rows.map((r) => r.ks.p));
  return rows.map((r, i) => {
    const because: ("mean" | "distribution")[] = [];
    if ((beyondAdj[i] as number) <= ALPHA) because.push("mean");
    if ((ksAdj[i] as number) <= ALPHA) because.push("distribution");
    const verdict: Verdict =
      because.length > 0
        ? { kind: "FAIL", because }
        : (tostAdj[i] as number) <= ALPHA
          ? { kind: "PASS" }
          : {
              kind: "INCONCLUSIVE",
              replicationsNeeded: replicationsForEquivalence(
                r.torvel,
                r.ciw,
                r.margin,
                ALPHA / rows.length,
              ),
            };
    return {
      kpi: r.kpi,
      ciw: r.ciw,
      torvel: r.torvel,
      relDiff: r.relDiff,
      relCi95: r.relCi95,
      tostP: tostAdj[i] as number,
      beyondP: beyondAdj[i] as number,
      ks: { d: r.ks.d, p: ksAdj[i] as number },
      verdict,
    };
  });
}
