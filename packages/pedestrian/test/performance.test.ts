import { advanceTo } from "@torvel/contracts";
import { describe, expect, it } from "vitest";
import { PedScenario, PedSimulation } from "../src/index.ts";

/**
 * 5,000 walkers at about 2 per m² step in about 7 ms on one laptop core (M-series,
 * Node 24): seven times real time at the 50 ms step. The bound, 50 ms, is the fastest
 * of five 20-step batches, so it holds on a loaded machine and still fails on an
 * order-of-magnitude regression (an O(n²) neighbour search takes seconds). Runs in the
 * heavy lane (packages/fixtures/vitest.config.ts).
 */
describe("pedestrian performance budget", () => {
  it("steps 5,000 walkers well within real time", () => {
    const scenario = PedScenario.parse({
      duration: { value: 600, unit: "s" },
      walls: [
        [
          [0, 0],
          [100, 0],
          [100, 60],
          [0, 60],
          [0, 0],
        ],
        [
          [50, 0],
          [50, 25],
        ],
        [
          [50, 35],
          [50, 60],
        ],
      ],
      areas: [
        {
          id: "out",
          kind: "exit",
          polygon: [
            [95, 25],
            [99, 25],
            [99, 35],
            [95, 35],
          ],
        },
      ],
      sources: [
        {
          id: "crowd",
          polygon: [
            [1, 1],
            [45, 1],
            [45, 59],
            [1, 59],
          ],
          arrivals: { kind: "batch", count: 5000 },
          route: ["out"],
        },
      ],
    });
    const sim = new PedSimulation(scenario, { trackSampleMs: 500 });
    // Warm the JIT and let every walker find room to appear (the exit is 50 m away).
    advanceTo(sim, 7_000);
    let perStep = Number.POSITIVE_INFINITY;
    for (let batch = 0; batch < 5; batch++) {
      const start = performance.now();
      advanceTo(sim, sim.nowMs + 20 * sim.stepMs);
      perStep = Math.min(perStep, (performance.now() - start) / 20);
    }
    console.info(`[perf] 5,000 walkers: ${perStep.toFixed(2)} ms per 50 ms step`);
    expect(sim.result().inside).toBe(5000);
    expect(perStep).toBeLessThan(50);
  });
});
