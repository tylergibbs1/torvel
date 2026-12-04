import { DetMath, type Histogram } from "@torvel/contracts";
import { quantile } from "../study/bootstrap.ts";

/** Most bins a histogram gets, however many values. */
const MAX_HISTOGRAM_BINS = 50;

/**
 * Equal-width histogram of `values`. The bin count is `bins` when given, else from the
 * Freedman–Diaconis width 2 IQR n^(−1/3) (Freedman & Diaconis 1981), falling back to Sturges'
 * ⌈log₂ n⌉ + 1 bins (Sturges 1926) when the interquartile range is 0; at most 50 bins. Bins are
 * [edge_i, edge_{i+1}), the last one closed. Null for no values; identical values get one bin.
 */
export function histogram(values: readonly number[], bins?: number): Histogram | null {
  const n = values.length;
  if (n === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const lo = sorted[0] as number;
  const hi = sorted[n - 1] as number;
  if (lo === hi) return { edges: [lo, hi], counts: [n] };
  let k = bins;
  if (k === undefined) {
    const iqr = quantile(sorted, 0.75) - quantile(sorted, 0.25);
    k =
      iqr > 0
        ? Math.ceil((hi - lo) / (2 * iqr * DetMath.exp(-DetMath.log(n) / 3)))
        : Math.ceil(DetMath.log(n) / Math.LN2) + 1;
  }
  k = Math.max(1, Math.min(MAX_HISTOGRAM_BINS, k));
  const width = (hi - lo) / k;
  const edges = Array.from({ length: k + 1 }, (_, i) => (i === k ? hi : lo + i * width));
  const counts = new Array<number>(k).fill(0);
  for (const v of sorted) {
    const i = Math.min(k - 1, Math.floor((v - lo) / width));
    counts[i] = (counts[i] as number) + 1;
  }
  return { edges, counts };
}
