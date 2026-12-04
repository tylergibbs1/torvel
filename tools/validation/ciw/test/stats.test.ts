import { studentTQuantile } from "@torvel/experiments";
import { describe, expect, it } from "vitest";
import {
  beyondMarginP,
  holmAdjust,
  ksTwoSample,
  replicationsForEquivalence,
  summarize,
  tostP,
  welch,
  welchInterval,
} from "../src/stats.ts";

const DF = (0.5 + 14 / 6) ** 2 / (0.5 ** 2 / 4 + (14 / 6) ** 2 / 5);

describe("summarize and welch", () => {
  it("matches hand-computed Welch statistics", () => {
    // var/n: 2.5/5 and 14/6; t = -4 / sqrt(2.8333); Welch–Satterthwaite df
    const a = summarize([1, 2, 3, 4, 5]);
    const b = summarize([2, 4, 6, 8, 10, 12]);
    expect(a).toEqual({ n: 5, mean: 3, sd: Math.sqrt(2.5) });
    const w = welch(a, b);
    expect(w.diff).toBe(-4);
    expect(w.diff / w.se).toBeCloseTo(-2.376354, 5);
    expect(w.df).toBeCloseTo(DF, 5);
    const [lo, hi] = welchInterval(w, 0.95);
    const half = studentTQuantile(0.975, w.df) * w.se;
    expect(lo).toBeCloseTo(-4 - half, 12);
    expect(hi).toBeCloseTo(-4 + half, 12);
  });
});

describe("tostP and beyondMarginP", () => {
  const w = { diff: 0.1, se: 0.2, df: 1e9 }; // effectively normal
  it("is the larger one-sided p of the two shifted tests", () => {
    // z = (1 - 0.1)/0.2 = 4.5 and (1 + 0.1)/0.2 = 5.5 -> p = P(Z > 4.5)
    expect(tostP(w, 1)).toBeCloseTo(3.398e-6, 8);
    // margin 0.3: z = (0.3 - 0.1)/0.2 = 1 -> 0.1587
    expect(tostP(w, 0.3)).toBeCloseTo(0.158655, 5);
  });
  it("says a gap well beyond the margin is significant", () => {
    expect(beyondMarginP({ diff: -1, se: 0.2, df: 1e9 }, 0.5)).toBeCloseTo(0.00621, 4);
    expect(beyondMarginP(w, 1)).toBeGreaterThan(0.99);
  });
  it("decides exactly when both samples are constant", () => {
    expect(tostP({ diff: 0, se: 0, df: Number.POSITIVE_INFINITY }, 0.1)).toBe(0);
    expect(beyondMarginP({ diff: 1, se: 0, df: Number.POSITIVE_INFINITY }, 0.1)).toBe(0);
  });
});

describe("ksTwoSample", () => {
  it("computes D over the pooled sample, including ties", () => {
    expect(ksTwoSample([1, 2, 3], [1, 2, 3]).d).toBe(0);
    expect(ksTwoSample([1, 2, 3, 4], [3, 4, 5, 6]).d).toBe(0.5);
    expect(ksTwoSample([1, 2], [3, 4]).d).toBe(1);
  });
  it("uses the asymptotic p-value with Stephens' correction", () => {
    const a = Array.from({ length: 100 }, (_, i) => i);
    const b = Array.from({ length: 100 }, (_, i) => i + 20);
    const { d, p } = ksTwoSample(a, b);
    expect(d).toBeCloseTo(0.2, 12);
    // lambda = (sqrt(50) + 0.12 + 0.11/sqrt(50)) * 0.2 = 1.4413 -> Q = 0.031377
    expect(p).toBeCloseTo(0.031378, 5);
  });
});

describe("holmAdjust", () => {
  it("multiplies by the remaining family size and keeps order monotone", () => {
    // R: p.adjust(c(0.01, 0.04, 0.03, 0.5), "holm") = 0.04 0.09 0.09 0.50
    const adj = holmAdjust([0.01, 0.04, 0.03, 0.5]);
    expect(adj.map((x) => Number(x.toFixed(10)))).toEqual([0.04, 0.09, 0.09, 0.5]);
  });
});

describe("replicationsForEquivalence", () => {
  const s = (mean: number, sd: number) => ({ n: 10, mean, sd });
  it("follows the normal-approximation TOST sample size", () => {
    // (1.6449 + 0.8416)^2 * (1 + 1) / 0.5^2 = 49.46 -> 50
    expect(replicationsForEquivalence(s(0, 1), s(0, 1), 0.5, 0.05)).toBe(50);
  });
  it("is null when the observed gap already reaches the margin", () => {
    expect(replicationsForEquivalence(s(1, 1), s(0, 1), 0.5, 0.05)).toBeNull();
  });
});
