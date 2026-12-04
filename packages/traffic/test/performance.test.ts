import { describe, expect, it } from "vitest";
import { TrafficScenario, TrafficSimulation } from "../src/index.ts";

/**
 * Eight signalised three-lane arterials, 3 km each, fed until 2,000 vehicles are on
 * the network at once; then the step time is measured: about 0.8 ms per 100 ms step
 * on one laptop core (M-series, Node 24). The bound, 20 ms, is the fastest of five
 * 20-step batches, so it holds on a loaded machine and still fails on an
 * order-of-magnitude regression. Runs in the heavy lane.
 */
describe("traffic performance", () => {
  it("steps 2,000 vehicles with lane changes and signals well within real time", () => {
    const n = 8;
    const scenario = TrafficScenario.parse({
      duration: { value: 1, unit: "h" },
      roads: Array.from({ length: n }, (_, i) => [
        {
          id: `in-${i}`,
          points: [
            [0, i * 50],
            [3000, i * 50],
          ],
          lanes: 3,
          end: { kind: "signal", signal: `lights-${i}` },
        },
        {
          id: `out-${i}`,
          points: [
            [3010, i * 50],
            [4000, i * 50],
          ],
          lanes: 3,
        },
      ]).flat(),
      turns: Array.from({ length: n }, (_, i) => ({ from: `in-${i}`, to: `out-${i}` })),
      signals: Array.from({ length: n }, (_, i) => ({
        id: `lights-${i}`,
        phases: [
          { roads: [`in-${i}`], green: 40 },
          { roads: [`out-${i}`], green: 20 },
        ],
        offset: i * 7,
      })),
      sources: Array.from({ length: n }, (_, i) => ({
        id: `feed-${i}`,
        perHour: 4000,
        routes: [{ roads: [`in-${i}`, `out-${i}`] }],
        mix: [
          { type: "car", weight: 9 },
          { type: "truck", weight: 1 },
        ],
      })),
    });
    const sim = new TrafficSimulation(scenario);
    const onNetwork = () => sim.result().onNetwork;
    while (onNetwork() < 2000) for (let k = 0; k < 50; k++) sim.step();
    let perStep = Number.POSITIVE_INFINITY;
    for (let batch = 0; batch < 5; batch++) {
      const t0 = performance.now();
      for (let k = 0; k < 20; k++) sim.step();
      perStep = Math.min(perStep, (performance.now() - t0) / 20);
    }
    console.info(`[perf] ${onNetwork()} vehicles: ${perStep.toFixed(2)} ms per 100 ms step`);
    expect(onNetwork()).toBeGreaterThanOrEqual(2000);
    expect(perStep).toBeLessThan(20);
  });
});
