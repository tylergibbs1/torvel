import { advanceTo } from "@torvel/contracts";
import { describe, expect, it } from "vitest";
import { PedScenario, PedSimulation } from "../src/index.ts";

/**
 * Budget: 5,000 walkers at about 2 per m² step in under 25 ms on a laptop core (measured
 * about 7 ms, M-series, Node 24), so a 20 Hz step runs at least twice real time even on a
 * slow CI machine. Runs in the heavy lane (packages/fixtures/vitest.config.ts).
 */
describe("pedestrian performance budget", () => {
  it("steps 5,000 walkers in under 25 ms", () => {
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
    advanceTo(sim, 2_000); // warm the JIT
    const start = performance.now();
    advanceTo(sim, 12_000);
    const perStep = (performance.now() - start) / 200;
    expect(sim.result().inside).toBe(5000);
    expect(perStep).toBeLessThan(25);
  });
});
