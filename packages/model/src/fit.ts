import { DetMath, type Distribution, type TimeUnit } from "@torvel/contracts";

// Fitting a distribution to observed times: maximum-likelihood estimates for each family and a
// Kolmogorov-Smirnov statistic to rank them (Law, Simulation Modeling and Analysis, 5th ed.,
// 2015, ch. 6: §6.5 for the estimators, §6.6.2 for the K-S test).

const { exp, log } = DetMath;

export const FIT_FAMILIES = ["exponential", "lognormal", "erlang", "uniform"] as const;
export type FitFamily = (typeof FIT_FAMILIES)[number];

export interface Fit {
  readonly family: FitFamily;
  readonly distribution: Distribution;
  /** Largest gap between the data's empirical CDF and the fitted one (smaller is better). */
  readonly ks: number;
  readonly logLikelihood: number;
}

/** Why a family cannot be fitted to the data. */
export interface Unfitted {
  readonly family: FitFamily;
  readonly reason: string;
}

const mean = (xs: readonly number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;

/** erf by Abramowitz and Stegun 7.1.26 (absolute error below 1.5e-7). */
function erf(x: number): number {
  const s = x < 0 ? -1 : 1;
  const a = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * a);
  const poly =
    t *
    (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  return s * (1 - poly * exp(-a * a));
}
const phi = (z: number) => 0.5 * (1 + erf(z / Math.SQRT2));

function logFactorial(n: number): number {
  let s = 0;
  for (let i = 2; i <= n; i++) s += log(i);
  return s;
}

interface Model {
  readonly distribution: Distribution;
  cdf(x: number): number;
  logPdf(x: number): number;
}

function erlangModel(k: number, m: number, unit: TimeUnit): Model {
  const rate = k / m;
  return {
    distribution: { kind: "erlang", k, mean: m, unit },
    cdf: (x) => {
      let term = 1;
      let sum = 1;
      for (let n = 1; n < k; n++) {
        term *= (rate * x) / n;
        sum += term;
      }
      return 1 - exp(-rate * x) * sum;
    },
    logPdf: (x) => k * log(rate) + (k - 1) * log(x) - rate * x - logFactorial(k - 1),
  };
}

function models(xs: readonly number[], unit: TimeUnit): Record<FitFamily, Model | string> {
  const n = xs.length;
  const m = mean(xs);
  const positive = xs.every((x) => x > 0);
  const lo = xs.reduce((a, b) => Math.min(a, b));
  const hi = xs.reduce((a, b) => Math.max(a, b));

  let lognormal: Model | string = "needs every value above 0";
  let erlang: Model | string = "needs every value above 0";
  if (positive) {
    const logs = xs.map((x) => log(x));
    const mu = mean(logs);
    const sigma = Math.sqrt(mean(logs.map((l) => (l - mu) * (l - mu))));
    lognormal =
      sigma === 0
        ? "needs values that differ"
        : {
            distribution: {
              kind: "lognormal",
              mean: exp(mu + (sigma * sigma) / 2),
              sd: exp(mu + (sigma * sigma) / 2) * Math.sqrt(exp(sigma * sigma) - 1),
              unit,
            },
            cdf: (x) => (x <= 0 ? 0 : phi((log(x) - mu) / sigma)),
            logPdf: (x) =>
              -log(x * sigma) -
              0.5 * log(2 * Math.PI) -
              ((log(x) - mu) * (log(x) - mu)) / (2 * sigma * sigma),
          };
    // Gamma shape: ln(alpha) - digamma(alpha) = s, approximated as in Minka (2002); the Erlang
    // shape is the neighbouring integer with the higher likelihood, the mean stays the MLE.
    const s = log(m) - mean(logs);
    if (s > 0) {
      const alpha = (3 - s + Math.sqrt((s - 3) * (s - 3) + 24 * s)) / (12 * s);
      const candidates = [Math.max(1, Math.floor(alpha)), Math.max(1, Math.ceil(alpha))];
      erlang = candidates
        .map((k) => erlangModel(Math.min(k, 1000), m, unit))
        .reduce((best, c) => (likelihood(xs, c) > likelihood(xs, best) ? c : best));
    } else erlang = "needs values that differ";
  }
  return {
    exponential:
      m > 0 && xs.every((x) => x >= 0)
        ? {
            distribution: { kind: "exponential", mean: m, unit },
            cdf: (x) => (x <= 0 ? 0 : 1 - exp(-x / m)),
            logPdf: (x) => -log(m) - x / m,
          }
        : "needs values of at least 0 with a mean above 0",
    lognormal,
    erlang,
    uniform:
      hi > lo && lo >= 0
        ? {
            distribution: { kind: "uniform", min: lo, max: hi, unit },
            cdf: (x) => Math.min(1, Math.max(0, (x - lo) / (hi - lo))),
            logPdf: () => -log(hi - lo),
          }
        : n > 0 && lo < 0
          ? "needs values of at least 0"
          : "needs values that differ",
  };
}

const likelihood = (xs: readonly number[], model: Model) =>
  xs.reduce((s, x) => s + model.logPdf(x), 0);

/** Kolmogorov-Smirnov D: the largest distance between the empirical and fitted CDFs. */
function ksStatistic(sorted: readonly number[], cdf: (x: number) => number): number {
  const n = sorted.length;
  let d = 0;
  sorted.forEach((x, i) => {
    const f = cdf(x);
    d = Math.max(d, (i + 1) / n - f, f - i / n);
  });
  return d;
}

/**
 * Fits each family in `families` to `values` (times in `unit`), best K-S statistic first.
 * Needs at least 2 values; families whose support the data leaves are listed in `unfitted`.
 */
export function fitDistributions(
  values: readonly number[],
  unit: TimeUnit,
  families: readonly FitFamily[] = FIT_FAMILIES,
): { fits: Fit[]; unfitted: Unfitted[] } {
  const sorted = [...values].sort((a, b) => a - b);
  const all = models(sorted, unit);
  const fits: Fit[] = [];
  const unfitted: Unfitted[] = [];
  for (const family of families) {
    const model = all[family];
    if (typeof model === "string") unfitted.push({ family, reason: model });
    else
      fits.push({
        family,
        distribution: model.distribution,
        ks: ksStatistic(sorted, model.cdf),
        logLikelihood: likelihood(sorted, model),
      });
  }
  return { fits: fits.sort((a, b) => a.ks - b.ks), unfitted };
}
