import { studentTQuantile } from "../stats/student-t.ts";

/**
 * Steady-state output analysis of one long run: MSER warm-up truncation (White 1997; White, Cobb
 * and Spratt 2000) and non-overlapping batch means (Schmeiser 1982; Law, Simulation Modeling and
 * Analysis, ch. 9). Both take a sequence of equally weighted values: per-entity observations in
 * the order they finished, or the means of equal-time buckets of a time-persistent quantity
 * (equal widths make the plain average of bucket means the time-weighted mean).
 */

export interface MserResult {
  /** Values to drop from the front. */
  readonly truncate: number;
  /** Batch size the statistic was computed on (MSER-m). */
  readonly batchSize: number;
  /** False when the minimum lies in the second half: the run is too short to trust it. */
  readonly reliable: boolean;
}

/**
 * MSER-m: average the series in batches of m, then choose the truncation d (in batches) that
 * minimises the squared standard error of the remaining mean, sum (x_i − mean_d)² / (n − d)².
 * The search covers every d leaving at least two batches; White et al. treat a minimum past the
 * midpoint as a sign the series has not settled.
 */
export function mser(values: readonly number[], batchSize = 5): MserResult | null {
  const batches: number[] = [];
  for (let i = 0; i + batchSize <= values.length; i += batchSize) {
    let s = 0;
    for (let j = i; j < i + batchSize; j++) s += values[j] as number;
    batches.push(s / batchSize);
  }
  const n = batches.length;
  if (n < 4) return null;
  // Suffix sums give each truncation's statistic in O(1).
  const sum = new Array<number>(n + 1).fill(0);
  const squares = new Array<number>(n + 1).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    const x = batches[i] as number;
    sum[i] = (sum[i + 1] as number) + x;
    squares[i] = (squares[i + 1] as number) + x * x;
  }
  let best = 0;
  let bestValue = Number.POSITIVE_INFINITY;
  for (let d = 0; d <= n - 2; d++) {
    const k = n - d;
    const s = sum[d] as number;
    const ss = Math.max(0, (squares[d] as number) - (s * s) / k);
    const z = ss / (k * k);
    if (z < bestValue) {
      bestValue = z;
      best = d;
    }
  }
  return { truncate: best * batchSize, batchSize, reliable: best <= n / 2 };
}

export interface BatchMeansResult {
  readonly batches: number;
  readonly batchSize: number;
  readonly mean: number;
  /** 95% Student-t interval on the batch means with batches − 1 degrees of freedom. */
  readonly halfWidth: number;
  readonly lower: number;
  readonly upper: number;
  /** Lag-1 autocorrelation of the batch means. */
  readonly lag1: number;
  /**
   * Correlation time of the values, (1 + r)/(1 − r) from their lag-1 autocorrelation r (exact
   * for an AR(1) process): roughly how many consecutive values carry one value's information.
   */
  readonly correlationTime: number;
  /**
   * `independent`: batches are at least five correlation times long and |lag1| of the batch
   * means is at most 2/√batches. `correlated`: batches are too short, so the interval is likely
   * too narrow; run longer. The lag-1 check alone has little power with 20 batches.
   */
  readonly verdict: "independent" | "correlated";
}

/** Most and fewest batches (Schmeiser 1982 finds 10 to 30 batches enough). */
const MAX_BATCHES = 20;
const MIN_BATCHES = 10;

/**
 * Non-overlapping batch means: split the values into `batches` contiguous batches of equal size
 * (dropping the remainder at the end) and treat the batch means as independent and normal.
 */
export function batchMeans(
  values: readonly number[],
  batches = MAX_BATCHES,
): BatchMeansResult | null {
  const b = Math.min(batches, values.length);
  if (b < MIN_BATCHES) return null;
  const size = Math.floor(values.length / b);
  const means: number[] = [];
  for (let k = 0; k < b; k++) {
    let s = 0;
    for (let j = k * size; j < (k + 1) * size; j++) s += values[j] as number;
    means.push(s / size);
  }
  const mean = means.reduce((a, x) => a + x, 0) / b;
  let ss = 0;
  let cross = 0;
  for (let k = 0; k < b; k++) {
    const d = (means[k] as number) - mean;
    ss += d * d;
    if (k > 0) cross += d * ((means[k - 1] as number) - mean);
  }
  const sd = Math.sqrt(ss / (b - 1));
  const halfWidth = (studentTQuantile(0.975, b - 1) * sd) / Math.sqrt(b);
  const lag1 = ss > 0 ? cross / ss : 0;
  const correlationTime = correlationTimeOf(values);
  return {
    batches: b,
    batchSize: size,
    mean,
    halfWidth,
    lower: mean - halfWidth,
    upper: mean + halfWidth,
    lag1,
    correlationTime,
    verdict:
      Math.abs(lag1) <= 2 / Math.sqrt(b) && size >= 5 * correlationTime
        ? "independent"
        : "correlated",
  };
}

function correlationTimeOf(values: readonly number[]): number {
  const n = values.length;
  const mean = values.reduce((a, x) => a + x, 0) / n;
  let ss = 0;
  let cross = 0;
  for (let i = 0; i < n; i++) {
    const d = (values[i] as number) - mean;
    ss += d * d;
    if (i > 0) cross += d * ((values[i - 1] as number) - mean);
  }
  const r = ss > 0 ? Math.min(0.999, Math.max(-0.999, cross / ss)) : 0;
  return Math.max(1, (1 + r) / (1 - r));
}
