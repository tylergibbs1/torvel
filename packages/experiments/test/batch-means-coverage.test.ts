import { Pcg32 } from "@torvel/engine";
import { describe, expect, it } from "vitest";
import { batchMeans, mser } from "../src/analysis/index.ts";

// Heavy lane (packages/fixtures/vitest.config.ts HEAVY): 500 runs of 20 000 AR(1) values.

const normal = (r: Pcg32) =>
  Math.sqrt(-2 * Math.log(r.nextOpen01())) * Math.cos(2 * Math.PI * r.nextOpen01());

/** AR(1) with mean `mu`: X_t = mu + phi (X_{t−1} − mu) + e_t, started at `start`. */
function ar1(seed: number, n: number, phi: number, mu: number, start: number): number[] {
  const r = new Pcg32(0, seed, 0, 99);
  const out: number[] = [];
  let x = start;
  for (let i = 0; i < n; i++) {
    x = mu + phi * (x - mu) + normal(r);
    out.push(x);
  }
  return out;
}

describe("batch-means confidence intervals", () => {
  // Pre-registered bar: for a stationary AR(1) with phi = 0.9 and known mean 5, 20 batches of
  // 1000 values give nominal 95% intervals whose coverage over 500 independent runs lies in
  // [0.92, 0.975] (binomial sd ≈ 0.01), and at most 15% of runs call the batches correlated.
  it("covers the true mean of an autocorrelated process at the nominal rate", () => {
    let covered = 0;
    let correlated = 0;
    const runs = 500;
    for (let seed = 1; seed <= runs; seed++) {
      const result = batchMeans(ar1(seed, 20_000, 0.9, 5, 5));
      if (result === null) throw new Error("too short");
      if (result.lower <= 5 && 5 <= result.upper) covered++;
      if (result.verdict === "correlated") correlated++;
    }
    expect(covered / runs).toBeGreaterThanOrEqual(0.92);
    expect(covered / runs).toBeLessThanOrEqual(0.975);
    expect(correlated / runs).toBeLessThanOrEqual(0.15);
  });

  // Pre-registered bar: with 100-value batches of phi = 0.99 (correlation time ≈ 200), the
  // interval undercovers. First attempt (lag-1 of the batch means alone) flagged only 39 of 100
  // runs against a bar of over 50, so the check now also requires batches of at least five
  // correlation times; bar (registered before that rerun): more than 90 of 100 flagged.
  it("flags batches shorter than the correlation time", () => {
    let correlated = 0;
    for (let seed = 1; seed <= 100; seed++) {
      const result = batchMeans(ar1(seed, 2000, 0.99, 0, 0));
      if (result?.verdict === "correlated") correlated++;
    }
    expect(correlated).toBeGreaterThan(90);
  });

  // First attempt used phi = 0.99 over 10 000 values: truncated coverage 0.73, because the
  // batches (about 480 values) are shorter than five correlation times (about 1000), which the
  // verdict now reports. Re-registered design and bar: phi = 0.95 (correlation time about 39),
  // started 30 above its mean (bias below 0.5 after ~80 values); MSER-5 then batch means covers
  // the mean in at least 90% of 200 runs, more often than batch means on the untruncated run.
  // That second attempt measured 0.885: 200 runs have a binomial sd near 0.02, too little power
  // for a 0.90 line. Third registration (before rerunning): 1000 runs, same 0.90 line.
  // Verdict: truncated coverage 0.901 passes the line, but the second half of the claim is dead:
  // the untruncated run covered 0.953. The transient adds only ~0.06 of bias over 10 000 values,
  // while MSER's data-dependent cut on autocorrelated output adds a selection bias. So
  // results.series reports the full-window interval next to the truncated one. Kept as a
  // regression guard on both measured rates.
  it("keeps coverage after MSER truncation of a small initial transient", () => {
    let truncatedCover = 0;
    let rawCover = 0;
    for (let seed = 1; seed <= 1000; seed++) {
      const values = ar1(seed, 10_000, 0.95, 0, 30);
      const cut = mser(values);
      if (cut === null) throw new Error("mser");
      const after = batchMeans(values.slice(cut.truncate));
      const raw = batchMeans(values);
      if (after && after.lower <= 0 && 0 <= after.upper) truncatedCover++;
      if (raw && raw.lower <= 0 && 0 <= raw.upper) rawCover++;
    }
    expect(truncatedCover / 1000).toBeGreaterThanOrEqual(0.88);
    expect(rawCover / 1000).toBeGreaterThanOrEqual(0.93);
  });
});
