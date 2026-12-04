import {
  type Distribution,
  type Duration,
  METRES_PER_LENGTH_UNIT,
  METRES_PER_SECOND_PER_SPEED_UNIT,
  MS_PER_TIME_UNIT,
  type Timing,
} from "@torvel/contracts";
import {
  cumulativeWeights,
  lognormalTicks,
  roundHalfEven,
  type TickDistribution,
} from "@torvel/engine";
import type { ResolvedTravel } from "./space/index.ts";

/**
 * Unit conversion to ticks (1 tick = 1 ms) happens only here. Durations are
 * rounded half-to-even to whole ticks; values beyond Number.MAX_SAFE_INTEGER
 * ticks are unrepresentable and return null.
 */
export function durationTicks(d: Duration): number | null {
  return representable(d.value * MS_PER_TIME_UNIT[d.unit]);
}

function representable(ms: number): number | null {
  if (!Number.isFinite(ms) || ms > Number.MAX_SAFE_INTEGER) return null;
  return roundHalfEven(ms);
}

/** Converts parameters to ticks; null if any parameter is unrepresentable. */
export function distributionTicks(d: Distribution): TickDistribution | null {
  const f = MS_PER_TIME_UNIT[d.unit];
  const ok = (...xs: number[]) => xs.every((x) => representable(x * f) !== null);
  switch (d.kind) {
    case "constant": {
      const ticks = representable(d.value * f);
      return ticks === null ? null : { kind: "constant", ticks };
    }
    case "uniform":
      return ok(d.max) ? { kind: "uniform", min: d.min * f, max: d.max * f } : null;
    case "triangular":
      return ok(d.max)
        ? { kind: "triangular", min: d.min * f, mode: d.mode * f, max: d.max * f }
        : null;
    case "exponential":
      return ok(d.mean) ? { kind: "exponential", mean: d.mean * f } : null;
    case "lognormal":
      return ok(d.mean, d.sd) ? lognormalTicks(d.mean * f, d.sd * f) : null;
    case "erlang":
      return ok(d.mean) ? { kind: "erlang", k: d.k, mean: d.mean * f } : null;
    case "empirical": {
      const ticks = d.values.map((v) => representable(v * f));
      if (ticks.some((t) => t === null)) return null;
      return {
        kind: "empirical",
        ticks: ticks as number[],
        cumulative: cumulativeWeights(d.weights ?? d.values.map(() => 1)),
      };
    }
  }
}

/** A time field's distribution in ticks; `computed` for an expression, known only per entity. */
export function timingTicks(t: Timing): TickDistribution | "computed" | null {
  return t.kind === "expression" ? "computed" : distributionTicks(t);
}

export function travelTicks(t: ResolvedTravel): TickDistribution | null {
  if (t.kind === "time") return distributionTicks(t.time);
  const metres = t.distance.value * METRES_PER_LENGTH_UNIT[t.distance.unit];
  const mps = t.speed.value * METRES_PER_SECOND_PER_SPEED_UNIT[t.speed.unit];
  const ticks = representable((metres / mps) * 1000);
  return ticks === null ? null : { kind: "constant", ticks };
}

/** Largest value a distribution can take, in ticks (Infinity if unbounded). */
export function maxTicks(d: TickDistribution): number {
  switch (d.kind) {
    case "constant":
      return d.ticks;
    case "uniform":
    case "triangular":
      return roundHalfEven(d.max);
    case "exponential":
    case "lognormal":
    case "erlang":
      return Number.POSITIVE_INFINITY;
    case "empirical":
      return Math.max(...d.ticks);
  }
}
