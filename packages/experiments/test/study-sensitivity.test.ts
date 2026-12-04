import { describe, expect, it } from "vitest";
import { monteCarloOutput } from "../src/study/montecarlo.ts";
import { normal, rngFor } from "../src/study/rng.ts";
import { sobolDesign, sobolIndices } from "../src/study/sobol.ts";

/**
 * Known-answer checks of the sensitivity estimators. Heavy lane (packages/fixtures/vitest.config.ts
 * HEAVY): thousands of model evaluations and bootstrap resamples.
 */

// Ishigami & Homma (1990) with a = 7, b = 0.1 on [−π, π]³; analytic indices (Saltelli et al.
// 2010 use the same values as reference).
const A = 7;
const B = 0.1;
function ishigami(u: readonly number[]): number {
  const [x1, x2, x3] = u.map((v) => -Math.PI + 2 * Math.PI * v) as [number, number, number];
  return Math.sin(x1) + A * Math.sin(x2) ** 2 + B * x3 ** 4 * Math.sin(x1);
}
const S1 = [0.3139, 0.4424, 0];
const ST = [0.5576, 0.4424, 0.2437];

describe("Sobol indices on Ishigami", () => {
  // Pre-registered bar: at N = 4096 (24 576 evaluations), design seed 11, every index within
  // 0.05 of its analytic value, and at least 5 of the 6 analytic values inside their 95%
  // bootstrap interval (500 resamples).
  it("recovers the analytic first-order and total indices", () => {
    const n = 4096;
    const points = sobolDesign(3, n, rngFor(11, "sobol"));
    const r = sobolIndices(3, n, points.map(ishigami), 500, rngFor(11, "bootstrap"));
    let covered = 0;
    r.factors.forEach((f, i) => {
      expect(Math.abs(f.first - (S1[i] as number))).toBeLessThan(0.05);
      expect(Math.abs(f.total - (ST[i] as number))).toBeLessThan(0.05);
      if (f.firstCi.lower <= (S1[i] as number) && (S1[i] as number) <= f.firstCi.upper) covered++;
      if (f.totalCi.lower <= (ST[i] as number) && (ST[i] as number) <= f.totalCi.upper) covered++;
    });
    expect(covered).toBeGreaterThanOrEqual(5);
  });
});

describe("Monte Carlo variance decomposition", () => {
  // Pre-registered bar: with parameter sd 2 (variance 4) and noise sd 3 (variance 9), 200 outer
  // samples x 5 inner replications, averaged over 50 seeds, the parameter and noise estimates
  // are each within 10% of the truth (the estimators are unbiased; this bounds the bias).
  it("is unbiased on simulated random-effects data", () => {
    let parameter = 0;
    let noise = 0;
    const seeds = 50;
    for (let s = 0; s < seeds; s++) {
      const rng = rngFor(s, "mc-test");
      const samples = Array.from({ length: 200 }, () => {
        const mu = 10 + 2 * normal(rng);
        return Array.from({ length: 5 }, () => mu + 3 * normal(rng));
      });
      const r = monteCarloOutput(samples).variance;
      parameter += r.parameter / seeds;
      noise += r.noise / seeds;
    }
    expect(Math.abs(parameter - 4) / 4).toBeLessThan(0.1);
    expect(Math.abs(noise - 9) / 9).toBeLessThan(0.1);
  });
});
