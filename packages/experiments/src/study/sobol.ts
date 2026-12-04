import { quantile } from "./bootstrap.ts";
import { below } from "./rng.ts";
import type { UnitPoint, UnitRng } from "./types.ts";

/**
 * Saltelli et al. (2010) design for first-order and total Sobol' indices: two independent
 * N × d sample matrices A (rows [0, N)) and B (rows [N, 2N)), then for each factor i the matrix
 * AB_i, A with column i taken from B (rows [(2 + i) N, (3 + i) N)). N (d + 2) points in all.
 */
export function sobolDesign(d: number, n: number, rng: UnitRng): UnitPoint[] {
  const draw = () => Array.from({ length: n }, () => Array.from({ length: d }, () => rng.next()));
  const a = draw();
  const b = draw();
  const ab = Array.from({ length: d }, (_, i) =>
    a.map((row, k) => row.map((v, j) => (j === i ? ((b[k] as number[])[j] as number) : v))),
  );
  return [...a, ...b, ...ab.flat()];
}

export interface SobolFactorIndices {
  readonly first: number;
  readonly firstCi: { readonly lower: number; readonly upper: number };
  readonly total: number;
  readonly totalCi: { readonly lower: number; readonly upper: number };
}

interface Group {
  readonly a: number;
  readonly b: number;
  readonly ab: readonly number[];
}

function indices(groups: readonly Group[], d: number): { v: number; s: number[]; t: number[] } {
  const n = groups.length;
  let sum = 0;
  for (const g of groups) sum += g.a + g.b;
  const mean = sum / (2 * n);
  let sq = 0;
  for (const g of groups) sq += (g.a - mean) * (g.a - mean) + (g.b - mean) * (g.b - mean);
  const v = sq / (2 * n - 1);
  const s: number[] = [];
  const t: number[] = [];
  for (let i = 0; i < d; i++) {
    let first = 0;
    let total = 0;
    for (const g of groups) {
      const abi = g.ab[i] as number;
      first += g.b * (abi - g.a);
      total += (g.a - abi) * (g.a - abi);
    }
    s.push(v > 0 ? first / n / v : 0);
    t.push(v > 0 ? total / (2 * n) / v : 0);
  }
  return { v, s, t };
}

/**
 * First-order indices by the Saltelli et al. (2010) estimator, (1/N) Σ f(B)(f(AB_i) − f(A)) / V,
 * and total-effect indices by Jansen's (1999), (1/2N) Σ (f(A) − f(AB_i))² / V, with V the sample
 * variance of f over A and B together. Intervals are 95% percentile bootstrap intervals over the
 * N row groups. Groups with any missing output are dropped; with fewer than two left, every
 * index is 0 with a zero-width interval and outputVariance is 0.
 */
export function sobolIndices(
  d: number,
  n: number,
  outputs: readonly (number | null)[],
  bootstrap: number,
  rng: UnitRng,
): { outputVariance: number; factors: SobolFactorIndices[] } {
  const groups: Group[] = [];
  for (let k = 0; k < n; k++) {
    const a = outputs[k];
    const b = outputs[n + k];
    const ab = Array.from({ length: d }, (_, i) => outputs[(2 + i) * n + k]);
    if (typeof a !== "number" || typeof b !== "number" || ab.some((x) => typeof x !== "number"))
      continue;
    groups.push({ a, b, ab: ab as number[] });
  }
  const zero = { lower: 0, upper: 0 };
  if (groups.length < 2) {
    return {
      outputVariance: 0,
      factors: Array.from({ length: d }, () => ({
        first: 0,
        firstCi: zero,
        total: 0,
        totalCi: zero,
      })),
    };
  }
  const point = indices(groups, d);
  const bootS: number[][] = Array.from({ length: d }, () => []);
  const bootT: number[][] = Array.from({ length: d }, () => []);
  const m = groups.length;
  for (let b = 0; b < bootstrap; b++) {
    const sample = Array.from({ length: m }, () => groups[below(rng, m)] as Group);
    const r = indices(sample, d);
    for (let i = 0; i < d; i++) {
      (bootS[i] as number[]).push(r.s[i] as number);
      (bootT[i] as number[]).push(r.t[i] as number);
    }
  }
  const ci = (xs: number[]) => {
    const sorted = xs.sort((x, y) => x - y);
    return { lower: quantile(sorted, 0.025), upper: quantile(sorted, 0.975) };
  };
  return {
    outputVariance: point.v,
    factors: Array.from({ length: d }, (_, i) => ({
      first: point.s[i] as number,
      firstCi: ci(bootS[i] as number[]),
      total: point.t[i] as number,
      totalCi: ci(bootT[i] as number[]),
    })),
  };
}
