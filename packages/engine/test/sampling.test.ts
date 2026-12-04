import { describe, expect, it } from "vitest";
import {
  cumulativeWeights,
  fnv1a64,
  lognormalTicks,
  normalQuantile,
  Pcg32,
  sampleTicks,
  type TickDistribution,
} from "../src/index.ts";

function moments(d: TickDistribution, n = 200_000) {
  const rng = new Pcg32(0, 11, 0, 3);
  let sum = 0;
  let sq = 0;
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < n; i++) {
    const x = sampleTicks(d, rng);
    expect(Number.isInteger(x)).toBe(true);
    sum += x;
    sq += x * x;
    min = Math.min(min, x);
    max = Math.max(max, x);
  }
  const mean = sum / n;
  return {
    mean,
    sd: Math.sqrt(sq / n - mean * mean),
    min,
    max,
    se: Math.sqrt(sq / n - mean * mean) / Math.sqrt(n),
  };
}

describe("sampling", () => {
  it("uniform stays in range with the right mean", () => {
    const m = moments({ kind: "uniform", min: 1000, max: 3000 });
    expect(m.min).toBeGreaterThanOrEqual(1000);
    expect(m.max).toBeLessThanOrEqual(3000);
    expect(Math.abs(m.mean - 2000)).toBeLessThan(5 * m.se);
  });

  it("triangular has mean (a+b+c)/3", () => {
    const m = moments({ kind: "triangular", min: 1000, mode: 2000, max: 6000 });
    expect(m.min).toBeGreaterThanOrEqual(1000);
    expect(m.max).toBeLessThanOrEqual(6000);
    expect(Math.abs(m.mean - 3000)).toBeLessThan(5 * m.se);
  });

  it("exponential has mean = sd", () => {
    const m = moments({ kind: "exponential", mean: 5000 });
    expect(Math.abs(m.mean - 5000)).toBeLessThan(5 * m.se);
    expect(Math.abs(m.sd - 5000) / 5000).toBeLessThan(0.02);
  });

  it("empirical respects weights", () => {
    const rng = new Pcg32(0, 5, 0, 9);
    const d: TickDistribution = {
      kind: "empirical",
      ticks: [10, 20],
      cumulative: cumulativeWeights([3, 1]),
    };
    let tens = 0;
    const n = 100_000;
    for (let i = 0; i < n; i++) if (sampleTicks(d, rng) === 10) tens++;
    expect(Math.abs(tens / n - 0.75)).toBeLessThan(5 * Math.sqrt((0.75 * 0.25) / n));
  });

  it("constant consumes no randomness", () => {
    const a = new Pcg32(0, 1, 0, 1);
    const b = new Pcg32(0, 1, 0, 1);
    sampleTicks({ kind: "constant", ticks: 7 }, a);
    expect(a.nextU32()).toBe(b.nextU32());
  });

  it.each<[number, number]>([
    [0.5, 0],
    [0.975, 1.9599639845400534],
    [0.025, -1.9599639845400538],
    [0.9, 1.2815515655446006],
    [0.3, -0.5244005127080408],
    [0.925, 1.439531470938456],
    [0.999, 3.090232306167813],
    [0.15865525393145707, -1],
    [1e-10, -6.361340902404057],
    [1e-300, -37.0470962993612],
  ])("normalQuantile(%d) matches AS241 to double precision", (p, z) => {
    expect(Math.abs(normalQuantile(p) - z)).toBeLessThanOrEqual(4e-16 * Math.max(1, Math.abs(z)));
  });

  it("normalQuantile is antisymmetric across the extreme draws", () => {
    const lo = 0.5 / 2 ** 32;
    expect(normalQuantile(1 - lo)).toBeCloseTo(-normalQuantile(lo), 6);
  });

  it("lognormal has the requested mean and sd and follows its CDF", () => {
    const d = lognormalTicks(10_000, 5_000);
    if (d.kind !== "lognormal") throw new Error("expected lognormal");
    const m = moments(d);
    expect(Math.abs(m.mean - 10_000)).toBeLessThan(5 * m.se);
    expect(Math.abs(m.sd - 5_000) / 5_000).toBeLessThan(0.03);
    const { mu, sigma } = d;
    ksBelowCritical(d, (x) => normalCdf((Math.log(x) - mu) / sigma));
  });

  it("erlang has mean k·θ, variance k·θ² and follows its CDF", () => {
    const k = 3;
    const m = moments({ kind: "erlang", k, mean: 9_000 });
    const sd = 9_000 / Math.sqrt(k);
    expect(Math.abs(m.mean - 9_000)).toBeLessThan(5 * m.se);
    expect(Math.abs(m.sd - sd) / sd).toBeLessThan(0.02);
    const rate = k / 9_000;
    ksBelowCritical({ kind: "erlang", k, mean: 9_000 }, (x) => {
      let term = 1;
      let sum = 1;
      for (let n = 1; n < k; n++) {
        term *= (rate * x) / n;
        sum += term;
      }
      return 1 - Math.exp(-rate * x) * sum;
    });
  });

  it("erlang with k = 1 is exponential and survives a large k", () => {
    const m1 = moments({ kind: "erlang", k: 1, mean: 5_000 });
    expect(Math.abs(m1.sd - 5_000) / 5_000).toBeLessThan(0.02);
    const m = moments({ kind: "erlang", k: 1000, mean: 5_000 }, 2_000);
    expect(Math.abs(m.mean - 5_000)).toBeLessThan(5 * m.se + 1);
    expect(m.min).toBeGreaterThan(0);
  });

  it.each<[TickDistribution, number]>([
    [lognormalTicks(10_000, 5_000), 1],
    [{ kind: "erlang", k: 1, mean: 1_000 }, 1],
    [{ kind: "erlang", k: 7, mean: 1_000 }, 7],
  ])("%j consumes a fixed number of draws per sample", (d, draws) => {
    const a = new Pcg32(0, 21, 0, 4);
    const b = new Pcg32(0, 21, 0, 4);
    for (let i = 0; i < 100; i++) {
      sampleTicks(d, a);
      for (let j = 0; j < draws; j++) b.nextU32();
      expect(a.nextU32()).toBe(b.nextU32());
    }
  });

  it.each<[string, TickDistribution, bigint]>([
    ["lognormal", lognormalTicks(10_000, 5_000), 7178558854805420358n],
    ["erlang", { kind: "erlang", k: 3, mean: 9_000 }, 7836471987636664246n],
  ])("%s samples are bit-identical to the recorded sequence", (_name, d, golden) => {
    const rng = new Pcg32(0, 42, 0, 54);
    const samples = Array.from({ length: 1000 }, () => sampleTicks(d, rng));
    expect(fnv1a64(samples.join(","))).toBe(golden);
  });
});

/** Kolmogorov–Smirnov statistic of 50 000 samples, against the 0.1% critical value. */
function ksBelowCritical(d: TickDistribution, cdf: (x: number) => number) {
  const n = 50_000;
  const rng = new Pcg32(0, 77, 0, 13);
  const xs = Array.from({ length: n }, () => sampleTicks(d, rng)).sort((a, b) => a - b);
  let dMax = 0;
  for (let i = 0; i < n; i++) {
    const f = cdf(xs[i] ?? 0);
    dMax = Math.max(dMax, (i + 1) / n - f, f - i / n);
  }
  expect(dMax).toBeLessThan(1.95 / Math.sqrt(n));
}

/** Standard normal CDF via erfc (Numerical Recipes erfcc, |error| < 1.2e-7). */
function normalCdf(z: number): number {
  const x = -z / Math.SQRT2;
  const t = 1 / (1 + 0.5 * Math.abs(x));
  const y =
    t *
    Math.exp(
      -x * x -
        1.26551223 +
        t *
          (1.00002368 +
            t *
              (0.37409196 +
                t *
                  (0.09678418 +
                    t *
                      (-0.18628806 +
                        t *
                          (0.27886807 +
                            t *
                              (-1.13520398 +
                                t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))),
    );
  return 0.5 * (x >= 0 ? y : 2 - y);
}
