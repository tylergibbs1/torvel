import { describe, expect, it } from "vitest";
import { TrafficScenario, TrafficSimulation } from "../src/index.ts";

/**
 * Eight signalised three-lane arterials, 3 km each, fed until 2,000 vehicles are on
 * the network at once; then the step time is measured. Interactive speed needs a
 * 100 ms step well under 100 ms of computation.
 */
describe("traffic performance", () => {
  it("steps 2,000 vehicles with lane changes and signals in under 20 ms", () => {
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
    const onNetwork = () => {
      const r = sim.result();
      return r.onNetwork;
    };
    while (onNetwork() < 2000) for (let k = 0; k < 50; k++) sim.step();
    const steps = 200;
    const t0 = performance.now();
    for (let k = 0; k < steps; k++) sim.step();
    const perStep = (performance.now() - t0) / steps;
    expect(onNetwork()).toBeGreaterThanOrEqual(2000);
    expect(perStep).toBeLessThan(20);
  });
});
