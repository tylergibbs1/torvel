import { describe, expect, it } from "vitest";
import { abcPmc, posteriorSummary } from "../src/study/abc.ts";
import { normal, rngFor } from "../src/study/rng.ts";
import type { UnitPrior } from "../src/study/types.ts";

const uniformPrior = (dim: number): UnitPrior => ({
  sample: (rng) => Array.from({ length: dim }, () => rng.next()),
  density: (x) => (x.every((v) => v >= 0 && v <= 1) ? 1 : 0),
});

describe("ABC population Monte Carlo", () => {
  it("is deterministic for a seed", async () => {
    const run = async () => {
      const noise = rngFor(1, "sim");
      return abcPmc({
        prior: uniformPrior(1),
        dim: 1,
        particles: 20,
        generations: 2,
        acceptRate: 0.5,
        rng: rngFor(1, "abc"),
        simulate: async (ps) =>
          ps.map((p) => Math.abs((p[0] as number) + 0.05 * normal(noise) - 0.4)),
      });
    };
    expect(await run()).toEqual(await run());
  });

  it("weights sum to one and failed simulations are never accepted", async () => {
    const { particles, generations } = await abcPmc({
      prior: uniformPrior(2),
      dim: 2,
      particles: 30,
      generations: 3,
      acceptRate: 0.5,
      rng: rngFor(2, "abc"),
      simulate: async (ps) =>
        ps.map((p) => ((p[0] as number) > 0.9 ? Number.POSITIVE_INFINITY : (p[0] as number))),
    });
    expect(particles.reduce((a, p) => a + p.weight, 0)).toBeCloseTo(1, 12);
    expect(particles.every((p) => Number.isFinite(p.distance))).toBe(true);
    expect(generations.map((g) => g.proposals)).toEqual([60, 60, 60]);
    // Adaptive tolerance shrinks from generation to generation.
    for (let g = 1; g < generations.length; g++) {
      expect((generations[g] as { epsilon: number }).epsilon).toBeLessThanOrEqual(
        (generations[g - 1] as { epsilon: number }).epsilon,
      );
    }
  });

  // Bar (set before running): theta ~ U(0, 1) (prior sd 0.2887); the simulator returns the mean of
  // the data, ybar ~ N(theta, 0.05²), observed 0.4; ybar is sufficient, so as the tolerance goes
  // to 0 the ABC posterior tends to the exact posterior N(0.4, 0.05²) (truncation at 0 and 1 is
  // negligible). With 200 particles, 6 generations, accept rate 0.5: posterior mean within
  // 0.1 × 0.2887 of 0.4 and sd within 30% of 0.05. A second coordinate that the distance
  // ignores must keep a posterior sd above 0.7 of its prior sd.
  it("recovers a conjugate normal posterior and flags an unidentified parameter", async () => {
    const noise = rngFor(5, "sim");
    const prior = uniformPrior(2);
    const { particles } = await abcPmc({
      prior,
      dim: 2,
      particles: 200,
      generations: 6,
      acceptRate: 0.5,
      rng: rngFor(5, "abc"),
      simulate: async (ps) =>
        ps.map((p) => Math.abs((p[0] as number) + 0.05 * normal(noise) - 0.4)),
    });
    const [theta, ignored] = posteriorSummary(particles, 2, prior, rngFor(5, "prior"));
    if (theta === undefined || ignored === undefined) throw new Error("two dimensions expected");
    console.log(`ABC theta ${JSON.stringify(theta)} ignored ${JSON.stringify(ignored)}`);
    expect(Math.abs(theta.mean - 0.4)).toBeLessThan(0.1 * theta.priorSd);
    expect(Math.abs(theta.sd - 0.05) / 0.05).toBeLessThan(0.3);
    expect(theta.q025).toBeLessThan(0.4);
    expect(theta.q975).toBeGreaterThan(0.4);
    expect(ignored.sd).toBeGreaterThan(0.7 * ignored.priorSd);
  });
});
