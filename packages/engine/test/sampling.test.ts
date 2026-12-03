import { describe, expect, it } from "vitest";
import { cumulativeWeights, Pcg32, sampleTicks, type TickDistribution } from "../src/index.ts";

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
});
