import { exp, log, log1p } from "./det-math.ts";
import { normalQuantile } from "./normal-quantile.ts";
import type { Pcg32 } from "./rng.ts";
import { roundHalfEven } from "./rounding.ts";

/**
 * A time distribution with parameters already converted to ticks (ms).
 * Samples are rounded half-to-even to whole ticks. Each kind consumes a fixed
 * number of 32-bit draws per sample, so streams stay aligned whatever the
 * values: constant none, erlang `k`, every other kind exactly one.
 *
 * lognormal: `mu`, `sigma` describe ln(sample in ticks) ~ Normal(mu, sigma²);
 * build it from a mean and sd with `lognormalTicks`. Sampled by inversion,
 * exp(mu + sigma·Φ⁻¹(U)) with AS241.
 * erlang: sum of `k` exponential phases of mean `mean / k` (rate per phase
 * k / mean), sampled as −(mean/k)·Σ ln(Uᵢ).
 */
export type TickDistribution =
  | { readonly kind: "constant"; readonly ticks: number }
  | { readonly kind: "uniform"; readonly min: number; readonly max: number }
  | {
      readonly kind: "triangular";
      readonly min: number;
      readonly mode: number;
      readonly max: number;
    }
  | { readonly kind: "exponential"; readonly mean: number }
  | { readonly kind: "lognormal"; readonly mu: number; readonly sigma: number }
  | { readonly kind: "erlang"; readonly k: number; readonly mean: number }
  | {
      readonly kind: "empirical";
      readonly ticks: readonly number[];
      /** Cumulative probabilities, last entry exactly 1. */
      readonly cumulative: readonly number[];
    };

export function sampleTicks(d: TickDistribution, rng: Pcg32): number {
  switch (d.kind) {
    case "constant":
      return d.ticks;
    case "uniform":
      return roundHalfEven(d.min + (d.max - d.min) * rng.nextOpen01());
    case "triangular": {
      const u = rng.nextOpen01();
      const { min: a, mode: c, max: b } = d;
      const x =
        u < (c - a) / (b - a)
          ? a + Math.sqrt(u * (b - a) * (c - a))
          : b - Math.sqrt((1 - u) * (b - a) * (b - c));
      return roundHalfEven(x);
    }
    case "exponential":
      return roundHalfEven(-d.mean * log(rng.nextOpen01()));
    case "lognormal":
      return roundHalfEven(exp(d.mu + d.sigma * normalQuantile(rng.nextOpen01())));
    case "erlang": {
      let sumLog = 0;
      for (let i = 0; i < d.k; i++) sumLog += log(rng.nextOpen01());
      return roundHalfEven((-d.mean / d.k) * sumLog);
    }
    case "empirical":
      return d.ticks[pickIndex(d.cumulative, rng.nextOpen01())] ?? 0;
  }
}

/** A lognormal with this mean and standard deviation (both in ticks, > 0). */
export function lognormalTicks(mean: number, sd: number): TickDistribution {
  const cv = sd / mean;
  const variance = log1p(cv * cv);
  return { kind: "lognormal", mu: log(mean) - variance / 2, sigma: Math.sqrt(variance) };
}

/** Index of the first cumulative weight >= u (binary search). */
export function pickIndex(cumulative: readonly number[], u: number): number {
  let lo = 0;
  let hi = cumulative.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((cumulative[mid] ?? 1) >= u) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

/** Smallest value the distribution can produce, in ticks. */
export function minTicks(d: TickDistribution): number {
  switch (d.kind) {
    case "constant":
      return d.ticks;
    case "uniform":
    case "triangular":
      return roundHalfEven(d.min);
    case "exponential":
    case "lognormal":
    case "erlang":
      return 0;
    case "empirical":
      return Math.min(...d.ticks);
  }
}

export function cumulativeWeights(weights: readonly number[]): number[] {
  const total = weights.reduce((s, w) => s + w, 0);
  let acc = 0;
  const out = weights.map((w) => {
    acc += w;
    return acc / total;
  });
  if (out.length > 0) out[out.length - 1] = 1;
  return out;
}
