import type { Pcg32 } from "./rng.ts";
import { roundHalfEven } from "./rounding.ts";

/**
 * A time distribution with parameters already converted to ticks (ms).
 * Samples are rounded half-to-even to whole ticks. Every non-constant kind
 * consumes exactly one 32-bit draw per sample; constant consumes none.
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
      return roundHalfEven(-d.mean * Math.log(rng.nextOpen01()));
    case "empirical":
      return d.ticks[pickIndex(d.cumulative, rng.nextOpen01())] ?? 0;
  }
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
