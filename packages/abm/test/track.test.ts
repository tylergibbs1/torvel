import { placeTracksAt } from "@torvel/contracts";
import { describe, expect, it } from "vitest";
import { AbmModel, type AbmModelInput, simulateAbm } from "../src/index.ts";
import { sirAgents } from "./models.ts";

const track = (input: AbmModelInput) =>
  simulateAbm(AbmModel.parse(input), { seed: 3, track: true }).track;

describe("agent tracks", () => {
  it("records every agent at every sample, with its state as the lane", () => {
    const sir = sirAgents(10, 2, 0.5, 0.2, 20);
    const t = track(sir);
    const result = simulateAbm(AbmModel.parse(sir), { seed: 3 });
    expect(t?.states).toEqual(["person.S", "person.I", "person.R"]);
    expect(t?.log.frameMs).toHaveLength(result.times.length);
    // Each frame's lanes count the agents in each state, as the counts do.
    result.times.forEach((_, k) => {
      const placed = placeTracksAt(t?.log ?? never(), t?.log.frameMs[k] ?? 0);
      const inState = (lane: number) => placed.filter((a) => a.lane === lane).length;
      expect([0, 1, 2].map(inState)).toEqual(
        ["S", "I", "R"].map((s) => result.counts.person?.[s]?.[k]),
      );
    });
  });

  it("stands agents without positions in a square lattice", () => {
    const t = track(sirAgents(10, 2, 0.5, 0.2, 5));
    expect(t?.extent).toEqual({ width: 4, height: 3 });
    const first = placeTracksAt(t?.log ?? never(), 0);
    expect(first.slice(0, 5).map((a) => [a.xMm, a.yMm])).toEqual([
      [500, 500],
      [1500, 500],
      [2500, 500],
      [3500, 500],
      [500, 1500],
    ]);
  });

  it("puts grid agents at cell centres inside the grid", () => {
    const t = track({
      ...sirAgents(6, 1, 0.5, 0.2, 5),
      environment: { kind: "grid", columns: 4, rows: 3 },
    });
    expect(t?.extent).toEqual({ width: 4, height: 3 });
    for (const a of placeTracksAt(t?.log ?? never(), 0)) {
      expect(a.xMm % 1000).toBe(500);
      expect(a.xMm).toBeLessThan(4000);
      expect(a.yMm).toBeLessThan(3000);
    }
  });

  it("is left out unless asked for", () => {
    expect(
      simulateAbm(AbmModel.parse(sirAgents(4, 1, 1, 1, 2)), { seed: 1 }).track,
    ).toBeUndefined();
  });
});

function never(): never {
  throw new Error("no track");
}
