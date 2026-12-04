import { DetMath } from "@torvel/contracts";
import { permutation } from "./rng.ts";
import type { UnitRng } from "./types.ts";

/**
 * Uncertainty handling for a noisy ranking search, after Hansen, Niederberger, Guzzella and
 * Koumoutsakos (2009, UH-CMA-ES). Each generation re-evaluates a few points on fresh noise and
 * measures how much their ranks move among all 2λ values. Rank changes larger than the 20th
 * percentile of what a uniformly random rank would give (θ = 0.2) mean noise is deciding the
 * ranking, so the number of replications averaged per point grows (by α = 1.5); a smoothed
 * measure below zero lets it shrink again (by α^(1/4)). Re-evaluation, not a larger step size, is
 * the treatment here: replications are what a simulation can spend, and averaging them reduces
 * the noise the ranking sees (Arnold and Beyer 2006 compare the two treatments).
 */
export interface UncertaintyHandler {
  /** Replications to average per point this generation. */
  readonly replications: number;
  /** Which of the λ points to re-evaluate this generation (indices, distinct). */
  pickReevaluated(lambda: number): number[];
  /**
   * Takes the first and the fresh evaluation of the re-evaluated points (same order as picked)
   * and all λ first evaluations; adapts `replications`; returns the uncertainty level s.
   */
  update(all: readonly number[], picked: readonly number[], fresh: readonly number[]): number;
}

const THETA = 0.2;
const ALPHA = 1.5;
const SMOOTHING = 0.3;

export function createUncertaintyHandler(opts: {
  readonly rng: UnitRng;
  readonly initial: number;
  readonly max: number;
}): UncertaintyHandler {
  let replications = opts.initial;
  let smoothed = 0;
  return {
    get replications() {
      return Math.round(replications);
    },
    pickReevaluated(lambda) {
      // λ_reev = max(0.1 λ, 1) with probabilistic rounding of the fraction.
      const target = Math.max(1, 0.1 * lambda);
      const whole = Math.floor(target);
      const count = Math.min(lambda, whole + (opts.rng.next() < target - whole ? 1 : 0));
      return permutation(opts.rng, lambda).slice(0, count);
    },
    update(all, picked, fresh) {
      const s = uncertaintyLevel(all, picked, fresh);
      smoothed = (1 - SMOOTHING) * smoothed + SMOOTHING * s;
      if (smoothed > 0) replications = Math.min(opts.max, replications * ALPHA);
      else
        replications = Math.max(opts.initial, replications / DetMath.exp(DetMath.log(ALPHA) / 4));
      return s;
    },
  };
}

/**
 * Hansen et al. (2009) eq. for s: the mean over re-evaluated points of 2|Δ_i| minus the rank-change
 * limits for both of its values, where Δ_i is the rank change of point i between its two values
 * among all λ + λ_reev values, excluding itself.
 */
export function uncertaintyLevel(
  all: readonly number[],
  picked: readonly number[],
  fresh: readonly number[],
): number {
  const values = [...all, ...fresh];
  const n = values.length;
  const order = values.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v || a.i - b.i);
  const rank = new Array<number>(n);
  order.forEach((o, r) => {
    rank[o.i] = r + 1;
  });
  let s = 0;
  picked.forEach((p, k) => {
    const rOld = rank[p] as number;
    const rNew = rank[all.length + k] as number;
    const diff = rNew - rOld;
    const delta = diff - Math.sign(diff);
    const newWorse = (fresh[k] as number) > (all[p] as number) ? 1 : 0;
    const oldWorse = (all[p] as number) > (fresh[k] as number) ? 1 : 0;
    s += 2 * Math.abs(delta) - limit(rNew - newWorse, n) - limit(rOld - oldWorse, n);
  });
  return s / Math.max(1, picked.length);
}

/** θ/2 quantile of |1 − R|, ..., |n − 1 − R|: rank changes a random rank would give. */
function limit(R: number, n: number): number {
  const d = Array.from({ length: n - 1 }, (_, i) => Math.abs(i + 1 - R)).sort((a, b) => a - b);
  const at = Math.min(d.length - 1, Math.max(0, Math.round((THETA / 2) * (d.length - 1))));
  return d[at] as number;
}
