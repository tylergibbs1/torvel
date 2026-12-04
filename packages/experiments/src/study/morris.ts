import { quantile } from "./bootstrap.ts";
import { below, permutation } from "./rng.ts";
import type { UnitPoint, UnitRng } from "./types.ts";

/** Bootstrap resamples of the trajectories behind each μ* interval. */
const MORRIS_BOOTSTRAP = 1000;

/**
 * Morris (1991) one-at-a-time trajectories on a `levels`-level grid of the unit cube. Each of the
 * `r` trajectories has d + 1 points; from a random base point it changes the factors one at a
 * time, in random order, by ±delta with delta = levels / (2 (levels − 1)). Trajectory t occupies
 * indices [t (d + 1), (t + 1)(d + 1)).
 */
export function morrisDesign(
  d: number,
  r: number,
  levels: number,
  rng: UnitRng,
): { points: UnitPoint[]; delta: number } {
  const delta = levels / (2 * (levels - 1));
  const points: UnitPoint[] = [];
  for (let t = 0; t < r; t++) {
    // A base level from the lower half of the grid, so base + delta is still on the grid.
    const base = Array.from({ length: d }, () => below(rng, levels / 2) / (levels - 1));
    const up = Array.from({ length: d }, () => rng.next() < 0.5);
    const x = base.map((b, j) => (up[j] ? b : b + delta));
    points.push([...x]);
    for (const j of permutation(rng, d)) {
      x[j] = up[j] ? (x[j] as number) + delta : (x[j] as number) - delta;
      points.push([...x]);
    }
  }
  return { points, delta };
}

export interface MorrisFactorEffect {
  readonly factor: string;
  readonly muStar: number;
  readonly muStarCi: { readonly lower: number; readonly upper: number };
  readonly mu: number;
  readonly sigma: number;
  readonly rank: number;
}

/**
 * Elementary effects per factor from a `morrisDesign`: (f(x') − f(x)) / (x'_j − x_j), in output
 * units per unit of the factor's range. `positions` are the factor values the model actually
 * received, scaled to [0, 1] over each factor's range, so a discrete factor whose decoded step
 * differs from the design's delta is divided by the step it really took. Reports μ (mean), μ* (mean absolute effect, Campolongo,
 * Cariboni & Saltelli 2007), σ (standard deviation) and a 95% percentile bootstrap interval of μ*
 * over trajectories. Trajectories with a missing output are dropped; with none left, the result
 * is empty.
 */
export function morrisEffects(
  positions: readonly UnitPoint[],
  outputs: readonly (number | null)[],
  factorIds: readonly string[],
  rng: UnitRng,
): MorrisFactorEffect[] {
  const d = factorIds.length;
  const r = Math.floor(positions.length / (d + 1));
  // effects[t][j]: elementary effect of factor j in complete trajectory t.
  const effects: number[][] = [];
  for (let t = 0; t < r; t++) {
    const start = t * (d + 1);
    const ys = outputs.slice(start, start + d + 1);
    if (ys.some((y) => y === null || y === undefined)) continue;
    const row = new Array<number>(d).fill(0);
    for (let k = 1; k <= d; k++) {
      const before = positions[start + k - 1] as UnitPoint;
      const after = positions[start + k] as UnitPoint;
      const j = after.findIndex((v, i) => v !== before[i]);
      const step = (after[j] as number) - (before[j] as number);
      row[j] = ((ys[k] as number) - (ys[k - 1] as number)) / step;
    }
    effects.push(row);
  }
  if (effects.length === 0) return [];
  const n = effects.length;
  const muStarOf = (rows: readonly number[], j: number) =>
    rows.reduce((s, t) => s + Math.abs((effects[t] as number[])[j] as number), 0) / rows.length;
  const all = Array.from({ length: n }, (_, t) => t);
  const boot: number[][] = factorIds.map(() => []);
  for (let b = 0; b < MORRIS_BOOTSTRAP; b++) {
    const rows = Array.from({ length: n }, () => below(rng, n));
    for (let j = 0; j < d; j++) (boot[j] as number[]).push(muStarOf(rows, j));
  }
  const out = factorIds.map((factor, j) => {
    const ee = effects.map((row) => row[j] as number);
    const mu = ee.reduce((s, v) => s + v, 0) / n;
    const sigma = n > 1 ? Math.sqrt(ee.reduce((s, v) => s + (v - mu) * (v - mu), 0) / (n - 1)) : 0;
    const sorted = (boot[j] as number[]).sort((a, b) => a - b);
    return {
      factor,
      muStar: muStarOf(all, j),
      muStarCi: { lower: quantile(sorted, 0.025), upper: quantile(sorted, 0.975) },
      mu,
      sigma,
      rank: 0,
    };
  });
  const order = out
    .map((_, j) => j)
    .sort(
      (a, b) =>
        (out[b] as MorrisFactorEffect).muStar - (out[a] as MorrisFactorEffect).muStar || a - b,
    );
  order.forEach((j, i) => {
    (out[j] as { rank: number }).rank = i + 1;
  });
  return out;
}
