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
  // the untruncated run covered 0.953. The explanation first given here (selection bias from a
  // data-dependent cut) was tested below and is wrong: the loss comes from unreliable cuts at the
  // end of the series. Kept as a regression guard on both measured rates.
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
  // Why did truncation lower coverage? Registered before running (two hypotheses, 1000 runs each,
  // binomial sd near 0.007):
  // H1, selection bias: the cut was chosen on the same values the interval then used. A cut
  //   chosen on independent data (C: one pilot replication of the same process; D: the average of
  //   five pilot replications, as results.series does with the replication-averaged series) gives
  //   coverage of at least 0.93 on the long design (φ = 0.95, start 30, 10 000 values), where the
  //   same-run cut (B) gave 0.901.
  // H2, bias against variance: on a short run (φ = 0.9, start 30, 2000 values) the transient's
  //   bias matters: the untruncated interval (A) covers below 0.93, the independent cut (D) covers
  //   at least 0.93, and the same-run cut (B) covers less than D.
  // Result: both dead. Long design: raw 0.953, same-run 0.901, pilot 0.892, five-pilot 0.893;
  // short design: raw 0.954, same-run 0.828, pilot 0.849, five-pilot 0.843. Independent cuts are
  // no better, and the untruncated run covers fine even on the short design.
  // Diagnosis (exploratory, not a claim): every fixed cut from 0 to 3000 values covers 0.95–0.96,
  // and so does a uniformly random cut of 0–195 values (0.953). The MSER cuts are mostly 25–200
  // values, but a few percent land at the very end (9985 of 10 000 values): MSER's statistic
  // divides by (n − d)², so a last pair of batches that happen to agree wins. The interval on the
  // 10–15 values left is meaningless. Those cuts are exactly the ones `reliable: false` flags
  // (minimum past the midpoint, White, Cobb and Spratt 2000), and the test applied them anyway.
  // H3, registered after that diagnosis and before rerunning: applying the cut only when it is
  // reliable (otherwise no truncation) covers at least 0.93 on both designs, whether the cut comes
  // from the same run or from five pilot replications.
  it("covers at the nominal rate when an unreliable MSER cut is not applied", () => {
    const design = (phi: number, n: number, seeds: number) => {
      let same = 0;
      let welch = 0;
      let unreliable = 0;
      const covers = (xs: number[]) => {
        const b = batchMeans(xs);
        return b !== null && b.lower <= 0 && 0 <= b.upper ? 1 : 0;
      };
      const cutOf = (xs: number[]) => {
        const m = mser(xs);
        if (m !== null && !m.reliable) unreliable++;
        return m?.reliable ? m.truncate : 0;
      };
      for (let seed = 1; seed <= seeds; seed++) {
        const values = ar1(seed, n, phi, 0, 30);
        const pilots = [1, 2, 3, 4, 5].map((k) => ar1(100_000 + seed * 10 + k, n, phi, 0, 30));
        const average = values.map((_, i) => pilots.reduce((a, p) => a + (p[i] as number), 0) / 5);
        same += covers(values.slice(cutOf(values)));
        welch += covers(values.slice(cutOf(average)));
      }
      return { same: same / seeds, welch: welch / seeds, unreliable: unreliable / (2 * seeds) };
    };
    const long = design(0.95, 10_000, 1000);
    const short = design(0.9, 2000, 1000);
    console.log(JSON.stringify({ long, short }));
    expect(long.same).toBeGreaterThanOrEqual(0.93);
    expect(long.welch).toBeGreaterThanOrEqual(0.93);
    expect(short.same).toBeGreaterThanOrEqual(0.93);
    expect(short.welch).toBeGreaterThanOrEqual(0.93);
  }, 600_000);

  it("separates MSER's selection bias from the transient's bias (dead, kept as a record)", () => {
    const design = (phi: number, n: number, seeds: number) => {
      const cover = { raw: 0, same: 0, pilot: 0, welch: 0 };
      const covers = (xs: number[]) => {
        const b = batchMeans(xs);
        return b !== null && b.lower <= 0 && 0 <= b.upper ? 1 : 0;
      };
      for (let seed = 1; seed <= seeds; seed++) {
        const values = ar1(seed, n, phi, 0, 30);
        const pilots = [1, 2, 3, 4, 5].map((k) => ar1(100_000 + seed * 10 + k, n, phi, 0, 30));
        const average = values.map((_, i) => pilots.reduce((a, p) => a + (p[i] as number), 0) / 5);
        const same = mser(values)?.truncate ?? 0;
        const pilot = mser(pilots[0] as number[])?.truncate ?? 0;
        const welch = mser(average)?.truncate ?? 0;
        cover.raw += covers(values);
        cover.same += covers(values.slice(same));
        cover.pilot += covers(values.slice(pilot));
        cover.welch += covers(values.slice(welch));
      }
      return {
        raw: cover.raw / seeds,
        same: cover.same / seeds,
        pilot: cover.pilot / seeds,
        welch: cover.welch / seeds,
      };
    };
    const long = design(0.95, 10_000, 1000);
    const short = design(0.9, 2000, 1000);
    console.log(JSON.stringify({ long, short }));
    // Guards on the measured rates of the dead hypotheses (an unguarded cut loses coverage).
    expect(long.raw).toBeGreaterThanOrEqual(0.93);
    expect(short.raw).toBeGreaterThanOrEqual(0.93);
    expect(long.same).toBeLessThan(0.93);
    expect(short.same).toBeLessThan(0.93);
  }, 600_000);
});
