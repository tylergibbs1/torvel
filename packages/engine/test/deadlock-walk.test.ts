import { type ObjectId, TorvelError } from "@torvel/contracts";
import { describe, expect, it } from "vitest";
import { createSimulation, type EngineModel } from "../src/index.ts";

const id = (s: string) => s as ObjectId;
const S = 1000;

/**
 * Two parts through A (one unit of a walking pool of 2) → work (0.2 s, one place) → give back
 * → B (needs both units) → exit. Units walk 10 s from home to A or B and 15 s back home.
 *
 * X: A at 0, its unit there at 10, work to 10.2, gives the unit back (home at 25.2), waits at
 * B for two units. Y: A at 10, its unit there at 20, work to 20.2, then waits for room at B.
 * At 20.2 B still waits for a unit walking home, so nothing is stuck yet. At 25.2 the unit is
 * home: B now needs Y's unit, and Y waits for B. No object refuses or takes anything then;
 * only the pool's own event changes the picture.
 */
const model: EngineModel = {
  entityTypes: [{ id: "part" as never, attributes: [] }],
  pools: [
    {
      id: id("op"),
      capacity: 2,
      schedule: null,
      movement: {
        sites: [id("op"), id("A"), id("B")],
        ticks: [
          [0, 10 * S, 10 * S],
          [15 * S, 0, 10 * S],
          [15 * S, 10 * S, 0],
        ],
        returnHome: true,
      },
    },
  ],
  schedules: [],
  nodes: [
    {
      kind: "source",
      id: id("src"),
      next: 1,
      entityType: 0,
      interarrival: { kind: "constant", ticks: S },
      startAt: 0,
      maxArrivals: 2,
      assign: [],
      whenBlocked: "queueAtSource",
    },
    {
      kind: "seize",
      id: id("A"),
      next: 2,
      capacity: 1,
      sets: [[{ pool: 0, quantity: 1 }]],
      priority: null,
      preemption: "none",
    },
    {
      kind: "delay",
      id: id("work"),
      next: 3,
      duration: { kind: "constant", ticks: 0.2 * S },
      capacity: 1,
    },
    { kind: "release", id: id("give"), next: 4, pools: null },
    {
      kind: "seize",
      id: id("B"),
      next: 5,
      capacity: 1,
      sets: [[{ pool: 0, quantity: 2 }]],
      priority: null,
      preemption: "none",
    },
    { kind: "sink", id: id("exit"), disposition: "completed" },
  ],
} as EngineModel;

describe("a deadlock closed by units walking home", () => {
  it("stops the run when the last unit gets home, though nothing refused anything then", () => {
    const sim = createSimulation(model, { seed: 1, horizon: 100 * S });
    let thrown: unknown;
    try {
      sim.runToHorizon();
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(TorvelError);
    expect((thrown as TorvelError).message).toMatch(
      /^Deadlock: "B" waits for units of "op", held by "work"; "work" waits for "B"\./,
    );
    expect(sim.now).toBe(25.2 * S);
  });
});
