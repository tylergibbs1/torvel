import { describe, expect, it } from "vitest";
import {
  absolute,
  describeVerdict,
  judgeEquivalence,
  relative,
  tQuantile,
} from "../src/oracle/equivalence.ts";
import type { AnalyticCheck } from "../src/types.ts";

/** `n` replication means evenly spaced over center ± spread/2. */
const replications = (center: number, spread: number, n = 30) =>
  Array.from({ length: n }, (_, i) => center + spread * (i / (n - 1) - 0.5));

describe("equivalence verdict", () => {
  it("rejects a run whose mean is 8% off even when its noise is large enough to cover the bias", () => {
    // Mean 1.08 against truth 1, spread ±0.3: the 99% interval is ±0.089, so the
    // truth lies inside it and the old "truth in the interval" rule passed this run.
    const v = judgeEquivalence(replications(1.08, 0.6), 1, relative(0.05));
    expect(v.kind).toBe("biased");
    expect(describeVerdict(v, 30)).toMatch(/more replications will not help/);
  });

  it("accepts a precise run 0.2% off that the old rule failed for being precise", () => {
    // ±0.001 spread gives a ±0.0003 interval that excludes 1, yet 0.2% is well within 2%.
    expect(judgeEquivalence(replications(1.002, 0.002), 1, relative(0.02)).kind).toBe("equivalent");
  });

  it("fails a noisy run near the truth and says how many replications would settle it", () => {
    const v = judgeEquivalence(replications(1.01, 0.6), 1, relative(0.05));
    if (v.kind !== "underpowered") throw new Error(`expected underpowered, got ${v.kind}`);
    expect(v.requiredReplications).toBeGreaterThan(30);
    expect(describeVerdict(v, 30)).toContain(`${v.requiredReplications - 30} more`);
    // With the same spread and mean, that many replications pass.
    const more = replications(1.01, 0.6, v.requiredReplications);
    expect(judgeEquivalence(more, 1, relative(0.05)).kind).toBe("equivalent");
  });

  it("uses an absolute margin as given", () => {
    expect(judgeEquivalence(replications(0.105, 0.002), 0.1, absolute(0.01)).kind).toBe(
      "equivalent",
    );
    expect(judgeEquivalence(replications(0.112, 0.002), 0.1, absolute(0.01)).kind).toBe("biased");
  });

  it("refuses too few replications rather than judging them", () => {
    expect(() => judgeEquivalence(replications(1, 0.1, 5), 1, relative(0.02))).toThrow(
      /at least 10/,
    );
  });

  it.each([0, -0.01, Number.NaN, 1])("refuses a relative tolerance of %f", (x) => {
    expect(() => relative(x)).toThrow(RangeError);
  });
});

describe("analytic check type", () => {
  it("cannot be declared without a tolerance and a provenance, or with a forged tolerance", () => {
    // @ts-expect-error tolerance and source are required
    const bare: AnalyticCheck = { metric: { kind: "wip" }, trueValue: 1 };
    const forged: AnalyticCheck = {
      metric: { kind: "wip" },
      trueValue: 1,
      // @ts-expect-error a tolerance comes only from relative() or absolute()
      tolerance: { kind: "relative", value: 0 },
      source: "ctmc",
    };
    expect([bare, forged]).toHaveLength(2);
  });
});

describe("t quantile", () => {
  it.each([
    [9, 3.249_836],
    [19, 2.860_935],
    [29, 2.756_386],
    [99, 2.626_405],
  ])("matches t(0.995, %i)", (df, exact) => {
    expect(Math.abs(tQuantile(df) - exact)).toBeLessThan(2e-4);
  });
});
