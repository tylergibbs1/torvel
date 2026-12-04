import { describe, expect, it } from "vitest";
import { knSelect } from "../src/study/kn.ts";
import { normal, rngFor } from "../src/study/rng.ts";
import type { UnitRng } from "../src/study/types.ts";

/** Normal systems with common-random-number correlation rho: X_ir = mu_i + √rho Z_r + √(1−rho) e_ir. */
function normalSystems(means: readonly number[], rho: number, rng: UnitRng) {
  const shared: number[] = [];
  return async (systems: readonly number[], r: number) => {
    while (shared.length <= r) shared.push(normal(rng));
    return systems.map(
      (s) =>
        (means[s] as number) +
        Math.sqrt(rho) * (shared[r] as number) +
        Math.sqrt(1 - rho) * normal(rng),
    );
  };
}

describe("KN ranking and selection", () => {
  it("selects a single system without sampling", async () => {
    const r = await knSelect({
      systems: 1,
      n0: 10,
      alpha: 0.05,
      delta: 1,
      direction: "maximize",
      maxReplications: 100,
      sample: async () => [],
    });
    expect(r).toEqual({ outcome: "selected", selected: 0, survivors: [0], replications: [0] });
  });

  it("selects the smallest mean when minimising and drops failed systems", async () => {
    const rng = rngFor(4, "kn-unit");
    const base = normalSystems([5, 3, 4, 1], 0, rng);
    const r = await knSelect({
      systems: 4,
      n0: 10,
      alpha: 0.05,
      delta: 0.5,
      direction: "minimize",
      maxReplications: 500,
      // System 3 (the best) fails at its 3rd replication, so it must be eliminated.
      sample: async (systems, rep) =>
        (await base(systems, rep)).map((v, i) => (systems[i] === 3 && rep === 2 ? null : v)),
    });
    expect(r.outcome).toBe("selected");
    expect(r.selected).toBe(1);
  });

  it("stops at the budget when systems are equal", async () => {
    const r = await knSelect({
      systems: 3,
      n0: 10,
      alpha: 0.05,
      delta: 0.01,
      direction: "maximize",
      maxReplications: 30,
      sample: normalSystems([0, 0, 0], 0, rngFor(9, "kn-eq")),
    });
    expect(r.outcome).toBe("budget-exhausted");
    expect(r.selected).toBeNull();
    expect(Math.max(...r.replications)).toBeLessThanOrEqual(30);
  });

  // Bar (set before running): k = 5 normal systems, sigma 1, slippage configuration (best mean
  // delta, others 0), delta = 1/√n0, n0 = 10, alpha = 0.05, 1000 macro-replications. PCS must be
  // at least 0.95 − 3 √(0.95 · 0.05 / 1000) = 0.9293, independently sampled and with CRN
  // correlation rho = 0.5; and CRN must use fewer total replications on average.
  it("meets its probability of correct selection, with and without CRN", async () => {
    const n0 = 10;
    const delta = 1 / Math.sqrt(n0);
    const means = [0, 0, delta, 0, 0];
    const bar = 0.95 - 3 * Math.sqrt((0.95 * 0.05) / 1000);
    const run = async (rho: number) => {
      const rng = rngFor(11, `kn-pcs-${rho}`);
      let correct = 0;
      let total = 0;
      for (let macro = 0; macro < 1000; macro++) {
        const r = await knSelect({
          systems: 5,
          n0,
          alpha: 0.05,
          delta,
          direction: "maximize",
          maxReplications: 100_000,
          sample: normalSystems(means, rho, rng),
        });
        if (r.selected === 2) correct++;
        total += r.replications.reduce((a, b) => a + b, 0);
      }
      return { pcs: correct / 1000, meanRuns: total / 1000 };
    };
    const independent = await run(0);
    const crn = await run(0.5);
    expect(independent.pcs).toBeGreaterThanOrEqual(bar);
    expect(crn.pcs).toBeGreaterThanOrEqual(bar);
    expect(crn.meanRuns).toBeLessThan(independent.meanRuns);
    // Recorded for docs/experiments-methods.md.
    console.log(`KN PCS independent ${JSON.stringify(independent)} CRN ${JSON.stringify(crn)}`);
  });
});
