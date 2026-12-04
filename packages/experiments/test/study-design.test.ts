import { Factor, type FactorInput } from "@torvel/contracts";
import { describe, expect, it } from "vitest";
import { histogram } from "../src/stats/histogram.ts";
import {
  coordinateKinds,
  decode,
  factorPositions,
  gridDesign,
  lhsDesign,
} from "../src/study/design.ts";
import { factorPrior, monteCarloDesign, normalCdf } from "../src/study/distributions.ts";
import { monteCarloOutput } from "../src/study/montecarlo.ts";
import { morrisDesign, morrisEffects } from "../src/study/morris.ts";
import { rngFor } from "../src/study/rng.ts";
import { sobolDesign, sobolIndices } from "../src/study/sobol.ts";

const factor = (input: Omit<FactorInput, "objectId" | "path">) =>
  Factor.parse({ objectId: "proc_a", path: ["capacity"], ...input });

const cont = factor({ id: "rate", domain: { kind: "continuous", min: 2, max: 6 } });
const int = factor({ id: "cap", domain: { kind: "integer", min: 1, max: 5 } });
const cat = factor({
  id: "rule",
  domain: { kind: "categorical", values: ["fifo", "lifo", "spt"] },
});

describe("designs", () => {
  it("decodes coordinates to the factor's values and kinds", () => {
    expect(coordinateKinds([cont, int, cat])).toEqual([
      { kind: "continuous" },
      { kind: "discrete", levels: 5 },
      { kind: "discrete", levels: 3 },
    ]);
    expect(decode([cont, int, cat], [0.5, 0.999, 0])).toEqual({ rate: 4, cap: 5, rule: "fifo" });
    expect(decode([cont, int, cat], [1, 0, 1])).toEqual({ rate: 6, cap: 1, rule: "spt" });
  });

  // Bar: every grid level decodes to the exact intended value, last factor fastest.
  it("grid round-trips every level exactly", () => {
    const points = gridDesign([cont, int, cat], 3);
    expect(points).toHaveLength(3 * 3 * 3);
    const values = points.map((p) => decode([cont, int, cat], p));
    expect(new Set(values.map((v) => v.rate))).toEqual(new Set([2, 4, 6]));
    expect(new Set(values.map((v) => v.cap))).toEqual(new Set([1, 3, 5]));
    expect(new Set(values.map((v) => v.rule))).toEqual(new Set(["fifo", "lifo", "spt"]));
    expect(values.slice(0, 3).map((v) => v.rule)).toEqual(["fifo", "lifo", "spt"]);
    // An integer grid asking for more levels than integers takes each integer once.
    expect(gridDesign([int], 20).map((p) => decode([int], p).cap)).toEqual([1, 2, 3, 4, 5]);
  });

  // Bar: each of the n strata of each dimension holds exactly one point.
  it("Latin hypercube uses every stratum once per dimension", () => {
    const n = 37;
    const points = lhsDesign(4, n, rngFor(9, "lhs"));
    for (let j = 0; j < 4; j++) {
      const strata = points.map((p) => Math.floor((p[j] as number) * n)).sort((a, b) => a - b);
      expect(strata).toEqual(Array.from({ length: n }, (_, i) => i));
    }
    expect(lhsDesign(4, n, rngFor(9, "lhs"))).toEqual(points);
  });
});

describe("input distributions", () => {
  it("normal CDF matches known values", () => {
    expect(normalCdf(0)).toBeCloseTo(0.5, 7);
    expect(normalCdf(1.959964)).toBeCloseTo(0.975, 6);
    expect(normalCdf(-1)).toBeCloseTo(0.158655, 6);
  });

  // Bar: each unit density integrates to 1 within 1e-3 (midpoint rule, 20 000 cells), and the
  // sample mean of 20 000 draws matches the density's mean within 0.01.
  it.each([
    factor({ id: "u", domain: { kind: "continuous", min: 0, max: 10 } }),
    factor({
      id: "t",
      domain: { kind: "continuous", min: 0, max: 10 },
      distribution: { kind: "triangular", mode: 2 },
    }),
    factor({
      id: "n",
      domain: { kind: "continuous", min: 0, max: 10 },
      distribution: { kind: "normal", mean: 3, sd: 2 },
    }),
    factor({
      id: "k",
      domain: { kind: "integer", min: 1, max: 6 },
      distribution: { kind: "normal", mean: 2, sd: 1 },
    }),
  ])("$id integrates to 1 and samples from its density", (f) => {
    const prior = factorPrior([f]);
    const cellsN = 20_000;
    let mass = 0;
    let first = 0;
    for (let i = 0; i < cellsN; i++) {
      const u = (i + 0.5) / cellsN;
      const p = prior.density([u]) / cellsN;
      mass += p;
      first += u * p;
    }
    expect(mass).toBeCloseTo(1, 3);
    const draws = monteCarloDesign([f], 20_000, rngFor(3, "mc"));
    const sampleMean = draws.reduce((s, p) => s + (p[0] as number), 0) / draws.length;
    expect(Math.abs(sampleMean - first)).toBeLessThan(0.01);
    expect(draws.every((p) => (p[0] as number) >= 0 && (p[0] as number) <= 1)).toBe(true);
  });
});

describe("Morris screening", () => {
  // Bar: on f = 10 x1 + 5 x2 + 1 x3 + 0 x4 + 4 x1 x2 the ranking is x1, x2, x3, x4; μ* of the
  // purely linear x3 and x4 equal |coef| exactly (1 and 0) with σ = 0; x1 and x2 carry σ > 0.
  it("ranks factors by known effects", () => {
    const f = (x: readonly number[]) =>
      10 * (x[0] as number) +
      5 * (x[1] as number) +
      (x[2] as number) +
      4 * (x[0] as number) * (x[1] as number);
    const { points, delta } = morrisDesign(4, 20, 4, rngFor(5, "morris"));
    expect(points).toHaveLength(20 * 5);
    expect(delta).toBeCloseTo(4 / 6, 12);
    for (const p of points) for (const v of p) expect(v >= 0 && v <= 1 + 1e-12).toBe(true);
    const effects = morrisEffects(points, points.map(f), ["a", "b", "c", "d"], rngFor(5, "boot"));
    expect(effects.map((e) => e.rank)).toEqual([1, 2, 3, 4]);
    expect(effects[2]?.muStar).toBeCloseTo(1, 9);
    expect(effects[2]?.sigma).toBeCloseTo(0, 9);
    expect(effects[3]?.muStar).toBe(0);
    expect(effects[0]?.sigma).toBeGreaterThan(0);
    for (const e of effects) {
      expect(e.muStarCi.lower).toBeLessThanOrEqual(e.muStar + 1e-12);
      expect(e.muStarCi.upper).toBeGreaterThanOrEqual(e.muStar - 1e-12);
    }
  });

  it("divides an integer factor's effect by the step the model really took", () => {
    // Regression: two integer levels (5, 6) and 4 design levels make a design step of 2/3 that
    // moves the integer by its whole range; f = slots must give μ* = 1 per full range, not 1.5.
    const slots = factor({ id: "slots", domain: { kind: "integer", min: 5, max: 6 } });
    const { points } = morrisDesign(1, 6, 4, rngFor(2, "m"));
    const outputs = points.map((p) => decode([slots], p).slots as number);
    const positions = points.map((p) => factorPositions([slots], p));
    const [effect] = morrisEffects(positions, outputs, ["slots"], rngFor(2, "b"));
    expect(effect?.muStar).toBeCloseTo(1, 12);
  });

  it("drops trajectories with a missing output", () => {
    const { points } = morrisDesign(2, 3, 4, rngFor(1, "m"));
    const outputs = points.map((p, i) => (i === 0 ? null : (p[0] as number)));
    const effects = morrisEffects(points, outputs, ["a", "b"], rngFor(1, "b"));
    expect(effects[0]?.muStar).toBeCloseTo(1, 12);
    expect(
      morrisEffects(
        points,
        points.map(() => null),
        ["a", "b"],
        rngFor(1, "b"),
      ),
    ).toEqual([]);
  });
});

describe("Sobol indices", () => {
  // Bar: on the additive f = 4 x1 + 2 x2 + 0 x3 with uniform inputs, S1 = (16, 4, 0)/20 and
  // ST = S1 for each factor, within 0.05. First run at N = 2048 missed (ST1 off by 0.053): the
  // Jansen estimator's standard error there is about 0.025, so the bar was ~2 SE. N = 8192 puts
  // it at ~4 SE; the bar itself is unchanged.
  it("first and total indices agree on an additive function", () => {
    const n = 8192;
    const points = sobolDesign(3, n, rngFor(2, "sobol"));
    expect(points).toHaveLength(n * 5);
    const outputs = points.map((x) => 4 * (x[0] as number) + 2 * (x[1] as number));
    const r = sobolIndices(3, n, outputs, 200, rngFor(2, "boot"));
    const expected = [0.8, 0.2, 0];
    r.factors.forEach((f, i) => {
      expect(Math.abs(f.first - (expected[i] as number))).toBeLessThan(0.05);
      expect(Math.abs(f.total - (expected[i] as number))).toBeLessThan(0.05);
    });
    expect(r.outputVariance).toBeCloseTo(20 / 12, 1);
  });
});

describe("Monte Carlo output", () => {
  it("splits spread into parameter and noise", () => {
    const r = monteCarloOutput([
      [1, 3],
      [5, 7],
      [9, 11],
    ]);
    // Sample means 2, 6, 10: var 16; within variance 2 each; parameter = 16 − 2/2 = 15.
    expect(r.variance).toEqual({ total: 17, parameter: 15, noise: 2, parameterShare: 15 / 17 });
    expect(r.mean.kind).toBe("interval");
    expect(r.quantiles.map((q) => q.p)).toEqual([0.05, 0.25, 0.5, 0.75, 0.95]);
    expect(monteCarloOutput([[1], [3]]).variance.parameterShare).toBeNull();
  });

  it("bins values with the last bin closed", () => {
    const h = histogram([0, 1, 2, 3, 4], 2);
    expect(h).toEqual({ edges: [0, 2, 4], counts: [2, 3] });
    expect(histogram([])).toBeNull();
    expect(histogram([5, 5])).toEqual({ edges: [5, 5], counts: [2] });
    const auto = histogram(Array.from({ length: 1000 }, (_, i) => i));
    expect(auto?.counts.reduce((s, c) => s + c, 0)).toBe(1000);
    expect(auto?.counts.length).toBeLessThanOrEqual(50);
  });
});
