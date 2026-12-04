/** Histogram bins over `[edges[i], edges[i + 1])`; the last bin also holds its upper edge. */
export interface Bins {
  readonly edges: readonly number[];
  readonly counts: readonly number[];
}

/** Type-7 quantile of sorted values. */
function quantile(sorted: readonly number[], p: number): number {
  const h = (sorted.length - 1) * p;
  const lo = Math.floor(h);
  const a = sorted[lo] ?? 0;
  const b = sorted[Math.min(sorted.length - 1, lo + 1)] ?? a;
  return a + (h - lo) * (b - a);
}

/** The smallest 1, 2 or 5 × 10^k at least `x`, so edges land on readable values. */
function niceStep(x: number): number {
  const p = 10 ** Math.floor(Math.log10(x));
  return ([1, 2, 5, 10].find((m) => m * p >= x) ?? 10) * p;
}

/**
 * Bins from the data: Freedman–Diaconis width (2·IQR·n^−1/3), falling back to Scott's rule when
 * the IQR is 0, rounded up to a readable step, with edges on multiples of it. `floor` keeps the
 * first edge at or above the quantity's lowest possible value (0 for a non-negative KPI).
 */
export function binsOf(values: readonly number[], floor: number | null = null): Bins | null {
  const xs = values.filter(Number.isFinite).toSorted((a, b) => a - b);
  const n = xs.length;
  if (n === 0) return null;
  const min = xs[0] as number;
  const max = xs[n - 1] as number;
  const iqr = quantile(xs, 0.75) - quantile(xs, 0.25);
  const mean = xs.reduce((s, v) => s + v, 0) / n;
  const sd = Math.sqrt(xs.reduce((s, v) => s + (v - mean) ** 2, 0) / Math.max(1, n - 1));
  const raw = iqr > 0 ? (2 * iqr) / Math.cbrt(n) : sd > 0 ? (3.49 * sd) / Math.cbrt(n) : 0;
  const width = niceStep(raw > 0 ? raw : Math.max(Math.abs(min) * 0.01, 1e-9));
  let start = Math.floor(min / width) * width;
  if (floor !== null) start = Math.max(floor, start);
  const k = Math.max(1, Math.floor((max - start) / width) + 1);
  const edges = Array.from({ length: k + 1 }, (_, i) => start + i * width);
  const counts = edges.slice(0, -1).map(() => 0);
  for (const x of xs) {
    const i = Math.min(k - 1, Math.floor((x - start) / width));
    counts[i] = (counts[i] ?? 0) + 1;
  }
  return { edges, counts };
}
