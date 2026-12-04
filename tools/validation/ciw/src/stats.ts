import { studentTCdf, studentTQuantile } from "@torvel/experiments";

export interface Summary {
  readonly n: number;
  readonly mean: number;
  readonly sd: number;
}

export function summarize(xs: readonly number[]): Summary {
  const n = xs.length;
  if (n < 2) throw new RangeError("need at least two values");
  const mean = xs.reduce((a, b) => a + b, 0) / n;
  const ss = xs.reduce((a, x) => a + (x - mean) ** 2, 0);
  return { n, mean, sd: Math.sqrt(ss / (n - 1)) };
}

/** Welch's comparison of means: `diff` = mean(a) - mean(b). */
export interface Welch {
  readonly diff: number;
  readonly se: number;
  readonly df: number;
}

export function welch(a: Summary, b: Summary): Welch {
  const va = a.sd ** 2 / a.n;
  const vb = b.sd ** 2 / b.n;
  const se = Math.sqrt(va + vb);
  const df =
    se === 0
      ? Number.POSITIVE_INFINITY
      : (va + vb) ** 2 / (va ** 2 / (a.n - 1) + vb ** 2 / (b.n - 1));
  return { diff: a.mean - b.mean, se, df };
}

/** Two-sided `level` confidence interval of the difference in means. */
export function welchInterval(w: Welch, level: number): readonly [number, number] {
  if (w.se === 0) return [w.diff, w.diff];
  const t = studentTQuantile(1 - (1 - level) / 2, w.df);
  return [w.diff - t * w.se, w.diff + t * w.se];
}

/** P(T > t) for the Welch statistic; degenerate (se = 0) cases are decided exactly. */
function upperP(t: number, df: number): number {
  if (Number.isNaN(t)) return 1;
  if (!Number.isFinite(df)) return t > 0 ? 0 : 1;
  return 1 - studentTCdf(t, df);
}

/**
 * Two one-sided tests of |diff| < margin (Schuirmann). Small p means the means
 * are equivalent within the margin.
 */
export function tostP(w: Welch, margin: number): number {
  if (!(margin > 0)) throw new RangeError("margin must be > 0");
  const lower = upperP((w.diff + margin) / w.se, w.df); // H0: diff <= -margin
  const upper = upperP((margin - w.diff) / w.se, w.df); // H0: diff >= margin
  return Math.max(lower, upper);
}

/** One-sided test of |diff| > margin. Small p means the means differ by more than the margin. */
export function beyondMarginP(w: Welch, margin: number): number {
  return upperP((Math.abs(w.diff) - margin) / w.se, w.df);
}

/** Kolmogorov's limiting survival function Q(λ) = 2 Σ (-1)^(k-1) exp(-2 k² λ²). */
function kolmogorovQ(lambda: number): number {
  if (lambda < 1e-3) return 1;
  let sum = 0;
  for (let k = 1; k <= 200; k++) {
    const term = 2 * (-1) ** (k - 1) * Math.exp(-2 * k * k * lambda * lambda);
    sum += term;
    if (Math.abs(term) < 1e-16) break;
  }
  return Math.min(1, Math.max(0, sum));
}

/**
 * Two-sample Kolmogorov–Smirnov test. p uses the asymptotic distribution with
 * Stephens' small-sample correction (accurate for n of a few dozen and up).
 */
export function ksTwoSample(a: readonly number[], b: readonly number[]): { d: number; p: number } {
  if (a.length === 0 || b.length === 0) throw new RangeError("samples must be non-empty");
  const x = [...a].sort((p, q) => p - q);
  const y = [...b].sort((p, q) => p - q);
  let i = 0;
  let j = 0;
  let d = 0;
  while (i < x.length && j < y.length) {
    const v = Math.min(x[i] as number, y[j] as number);
    while (i < x.length && (x[i] as number) <= v) i++;
    while (j < y.length && (y[j] as number) <= v) j++;
    d = Math.max(d, Math.abs(i / x.length - j / y.length));
  }
  const ne = (x.length * y.length) / (x.length + y.length);
  const sq = Math.sqrt(ne);
  return { d, p: kolmogorovQ((sq + 0.12 + 0.11 / sq) * d) };
}

/** Holm-adjusted p-values (monotone), comparable directly with `alpha`. */
export function holmAdjust(ps: readonly number[]): number[] {
  const order = ps.map((p, i) => ({ p, i })).sort((a, b) => a.p - b.p);
  const out = ps.map(() => 1);
  let running = 0;
  for (const [rank, { p, i }] of order.entries()) {
    running = Math.max(running, Math.min(1, (ps.length - rank) * p));
    out[i] = running;
  }
  return out;
}

/**
 * Replications per simulator for TOST to pass with probability `power`, if
 * the true difference and spreads are as observed. Null when the observed
 * difference already reaches the margin (no number of replications helps).
 */
export function replicationsForEquivalence(
  a: Summary,
  b: Summary,
  margin: number,
  alpha: number,
  power = 0.8,
): number | null {
  const gap = margin - Math.abs(a.mean - b.mean);
  if (!(gap > 0)) return null;
  const z = (p: number) => studentTQuantile(p, 1e7);
  const n = ((z(1 - alpha) + z(power)) ** 2 * (a.sd ** 2 + b.sd ** 2)) / gap ** 2;
  return Math.max(2, Math.ceil(n));
}
