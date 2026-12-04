import { DetMath } from "@torvel/contracts";
import { substream } from "@torvel/engine";
import { describe, expect, it } from "vitest";
import { empiricalOf, fitDistributions } from "../src/index.ts";

const draws = (n: number, purpose: string, draw: (u: () => number) => number) => {
  const rng = substream(7, "fit", purpose);
  return Array.from({ length: n }, () => draw(() => rng.nextOpen01()));
};
const exponential = (mean: number) => (u: () => number) => -mean * DetMath.log(u());

describe("fitDistributions", () => {
  it("recovers an exponential mean and ranks it first", () => {
    const { fits } = fitDistributions(draws(4000, "exp", exponential(3)), "s");
    expect(fits[0]?.family).toBe("exponential");
    const exp = fits.find((f) => f.family === "exponential");
    expect(exp?.distribution.kind === "exponential" && exp.distribution.mean).toBeCloseTo(3, 0);
    // K-S D for the true family shrinks like 1/sqrt(n); 1.36/sqrt(4000) is the 5% critical value.
    expect(exp?.ks).toBeLessThan(1.36 / Math.sqrt(4000));
  });

  it("recovers an Erlang shape and a lognormal's mean and sd", () => {
    const erlang = draws(
      4000,
      "erlang",
      (u) => exponential(1)(u) + exponential(1)(u) + exponential(1)(u),
    );
    const e = fitDistributions(erlang, "min").fits.find((f) => f.family === "erlang");
    expect(e?.distribution).toMatchObject({ kind: "erlang", k: 3, unit: "min" });
    expect(e?.ks).toBeLessThan(1.36 / Math.sqrt(4000));

    // ln X ~ N(0, 0.5²): mean e^0.125 = 1.1331, sd 1.1331 × sqrt(e^0.25 - 1) = 0.6039.
    const normal = (u: () => number) =>
      Math.sqrt(-2 * DetMath.log(u())) * Math.cos(2 * Math.PI * u());
    const lognormal = draws(4000, "lognormal", (u) => DetMath.exp(0.5 * normal(u)));
    const l = fitDistributions(lognormal, "s").fits[0];
    expect(l?.family).toBe("lognormal");
    expect(l?.distribution.kind === "lognormal" && l.distribution.mean).toBeCloseTo(1.133, 1);
    expect(l?.distribution.kind === "lognormal" && l.distribution.sd).toBeCloseTo(0.604, 1);
  });

  it("says why a family does not fit instead of fitting it", () => {
    const { fits, unfitted } = fitDistributions([0, 1, 2], "s");
    expect(fits.map((f) => f.family).sort()).toEqual(["exponential", "triangular", "uniform"]);
    expect(unfitted).toEqual([
      { family: "lognormal", reason: "needs every value above 0" },
      { family: "erlang", reason: "needs every value above 0" },
    ]);
  });

  it("fits a triangular by hand: ends one spacing past the extremes, mode by likelihood", () => {
    // [2, 3, 4]: spacing 1, so a = 1, b = 5. log M(c) for c = 2, 3, 4 is ln 2 - 2 ln 3, -2 ln 2,
    // ln 2 - 2 ln 3: the middle one (-1.386) wins.
    expect(fitDistributions([4, 2, 3], "s", ["triangular"]).fits[0]?.distribution).toEqual({
      kind: "triangular",
      min: 1,
      mode: 3,
      max: 5,
      unit: "s",
    });
    // [1, 2, 6]: spacing 2.5, a = max(0, -1.5) = 0, b = 8.5. log M(1) = ln 6.5 + ln 2.5 - 2 ln 7.5
    // = -1.242, log M(2) = -ln 2 + ln 2.5 - ln 6.5 = -1.648, log M(6) = ln 2 - 2 ln 6 = -2.890.
    const skewed = fitDistributions([1, 2, 6], "min", ["triangular"]).fits[0];
    expect(skewed?.distribution).toEqual({
      kind: "triangular",
      min: 0,
      mode: 1,
      max: 8.5,
      unit: "min",
    });
  });

  it("recovers a triangular's mode from draws", () => {
    // Inverse CDF of triangular(2, 3, 7): F(c) = 1/5.
    const tri = (u: () => number) => {
      const p = u();
      return p < 0.2 ? 2 + Math.sqrt(p * 5 * 1) : 7 - Math.sqrt((1 - p) * 5 * 4);
    };
    const t = fitDistributions(draws(4000, "tri", tri), "s").fits.find(
      (f) => f.family === "triangular",
    );
    expect(t?.distribution.kind === "triangular" && t.distribution.mode).toBeCloseTo(3, 0);
    expect(t?.ks).toBeLessThan(1.36 / Math.sqrt(4000));
  });

  it("stores the data as an empirical distribution, weighted only when values repeat", () => {
    expect(empiricalOf([3, 1, 3, 2], "s")).toEqual({
      kind: "empirical",
      values: [1, 2, 3],
      weights: [1, 1, 2],
      unit: "s",
    });
    expect(empiricalOf([2, 1], "h")).toEqual({ kind: "empirical", values: [1, 2], unit: "h" });
  });
});
