import { DetMath } from "@torvel/contracts";
import { substream } from "@torvel/engine";
import { describe, expect, it } from "vitest";
import { fitDistributions } from "../src/index.ts";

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
    expect(fits.map((f) => f.family).sort()).toEqual(["exponential", "uniform"]);
    expect(unfitted).toEqual([
      { family: "lognormal", reason: "needs every value above 0" },
      { family: "erlang", reason: "needs every value above 0" },
    ]);
  });
});
