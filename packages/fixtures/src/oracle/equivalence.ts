/**
 * Equivalence acceptance for stochastic fixtures (docs/audits/validation-data.md §6.1).
 *
 * A run passes only when its whole two-sided 99% interval for the mean lies
 * inside trueValue ± δ. This is two one-sided tests (TOST) at α = 0.005 each:
 * a noisy run gets a wider interval and so fails instead of passing.
 */

declare const toleranceBrand: unique symbol;

/** Equivalence margin δ, either a share of the true value or an absolute amount. */
export type Tolerance = {
  readonly kind: "relative" | "absolute";
  readonly value: number;
} & { readonly [toleranceBrand]: true };

function tolerance(kind: Tolerance["kind"], value: number): Tolerance {
  if (!(value > 0 && Number.isFinite(value))) {
    throw new RangeError(`${kind} tolerance must be a positive finite number, got ${value}`);
  }
  return { kind, value } as Tolerance;
}

/** δ = share · |trueValue|, for example `relative(0.02)` for ±2%. */
export const relative = (share: number): Tolerance => {
  if (share >= 1) throw new RangeError(`relative tolerance must be below 1, got ${share}`);
  return tolerance("relative", share);
};

/** δ in the metric's own unit, for example `absolute(0.01)` for a state share. */
export const absolute = (amount: number): Tolerance => tolerance("absolute", amount);

/** Margins agreed in validation-data §6.1; a fixture names the one each check uses. */
export const AGREED_TOLERANCE = {
  /** Throughput and utilization. */
  rate: relative(0.02),
  /** Mean WIP, occupancy and time in system. */
  level: relative(0.05),
  /** Share of time in a state. */
  share: absolute(0.01),
} as const;

/** Where a fixture's true value comes from. */
export type Provenance = "closed-form" | "ctmc" | "hand-trace";

export interface Interval {
  readonly mean: number;
  readonly half: number;
}

export interface Band {
  readonly low: number;
  readonly high: number;
}

export type Verdict =
  | { readonly kind: "equivalent"; readonly ci: Interval; readonly band: Band }
  /** |mean − truth| ≥ δ: more replications cannot make this pass. */
  | { readonly kind: "biased"; readonly ci: Interval; readonly band: Band }
  /** The mean is inside the band but the interval is too wide to show it. */
  | {
      readonly kind: "underpowered";
      readonly ci: Interval;
      readonly band: Band;
      readonly requiredReplications: number;
    };

/** Fewer replications make the t quantile approximation and the variance estimate unreliable. */
export const MIN_REPLICATIONS = 10;

/**
 * Judges replication-level values (one number per replication) against a
 * true value with margin δ.
 */
export function judgeEquivalence(
  samples: readonly number[],
  trueValue: number,
  tol: Tolerance,
): Verdict {
  const n = samples.length;
  if (n < MIN_REPLICATIONS) {
    throw new RangeError(`need at least ${MIN_REPLICATIONS} replications, got ${n}`);
  }
  if (samples.some((x) => !Number.isFinite(x))) throw new RangeError("non-finite sample");
  const delta = tol.kind === "relative" ? tol.value * Math.abs(trueValue) : tol.value;
  if (!(delta > 0)) throw new RangeError(`relative tolerance needs a non-zero true value`);
  const mean = samples.reduce((s, x) => s + x, 0) / n;
  const sd = Math.sqrt(samples.reduce((s, x) => s + (x - mean) ** 2, 0) / (n - 1));
  const ci = { mean, half: (tQuantile(n - 1) * sd) / Math.sqrt(n) };
  const band = { low: trueValue - delta, high: trueValue + delta };
  const bias = Math.abs(mean - trueValue);
  if (bias >= delta) return { kind: "biased", ci, band };
  if (ci.half <= delta - bias) return { kind: "equivalent", ci, band };
  return {
    kind: "underpowered",
    ci,
    band,
    requiredReplications: replicationsFor(sd, delta - bias),
  };
}

/** Smallest n whose interval half-width t(n−1)·sd/√n is at most `half`. */
function replicationsFor(sd: number, half: number): number {
  let n = Math.max(MIN_REPLICATIONS, Math.ceil(((2.575_829 * sd) / half) ** 2));
  while ((tQuantile(n - 1) * sd) / Math.sqrt(n) > half) n++;
  return n;
}

/** One-line explanation of a verdict, for test failure messages. */
export function describeVerdict(v: Verdict, replications: number): string {
  const f = (x: number) => x.toPrecision(6);
  const head = `mean ${f(v.ci.mean)} ± ${f(v.ci.half)} (99%), band [${f(v.band.low)}, ${f(v.band.high)}]`;
  switch (v.kind) {
    case "equivalent":
      return `${head}: equivalent`;
    case "biased":
      return `${head}: the mean is outside the band, so more replications will not help`;
    case "underpowered":
      return `${head}: the interval is too wide; run at least ${v.requiredReplications} replications (${v.requiredReplications - replications} more) or lengthen each run`;
  }
}

/**
 * Two-sided 99% Student-t quantile t(0.995, df), by the Cornish–Fisher
 * expansion around the normal quantile (Abramowitz & Stegun 26.7.5). Within
 * 2e-4 of the exact value for df ≥ 9. The exact solver lives in
 * @torvel/experiments, which depends on this package.
 */
export function tQuantile(df: number): number {
  const z = 2.575_829_303_549; // Φ⁻¹(0.995)
  const z2 = z * z;
  const g1 = (z * (z2 + 1)) / 4;
  const g2 = (z * ((5 * z2 + 16) * z2 + 3)) / 96;
  const g3 = (z * (((3 * z2 + 19) * z2 + 17) * z2 - 15)) / 384;
  const g4 = (z * ((((79 * z2 + 776) * z2 + 1482) * z2 - 1920) * z2 - 945)) / 92_160;
  return z + g1 / df + g2 / df ** 2 + g3 / df ** 3 + g4 / df ** 4;
}
