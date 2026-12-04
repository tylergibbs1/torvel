import type { ObjectId } from "@torvel/contracts";
import { describe, expect, it } from "vitest";
import { createCoupledSimulation, type EngineModel } from "../src/index.ts";

const id = (s: string) => s as ObjectId;
const MIN = 60_000;

/**
 * A driven source → unbounded queue → processor (10 min, constant) → sink. With `pooled`
 * the processor has 10 slots and each job needs one unit of a pool `crew` instead; with
 * `walk` the crew walks 2 min from home to the processor and back.
 */
function line(pooled: boolean, walk = false): EngineModel {
  const movement = walk
    ? {
        sites: [id("crew"), id("proc")],
        ticks: [
          [0, 2 * MIN],
          [2 * MIN, 0],
        ],
        returnHome: true,
      }
    : null;
  return {
    entityTypes: [{ id: "part" as never, attributes: [] }],
    pools: pooled ? [{ id: id("crew"), capacity: 1, schedule: null, movement }] : [],
    schedules: [],
    nodes: [
      {
        kind: "source",
        id: id("src"),
        next: 1,
        entityType: 0,
        interarrival: { kind: "constant", ticks: 1_000 * MIN },
        startAt: 0,
        maxArrivals: null,
        assign: [],
        whenBlocked: "queueAtSource",
      },
      {
        kind: "queue",
        id: id("buf"),
        next: 2,
        capacity: Number.POSITIVE_INFINITY,
        discipline: { kind: "fifo" },
        whenFull: "block",
        timeout: null,
      },
      {
        kind: "processor",
        id: id("proc"),
        next: 3,
        slots: pooled ? 10 : 1,
        processTime: { kind: "constant", ticks: 10 * MIN },
        resources: pooled ? [{ pool: 0, quantity: 1 }] : [],
        schedule: null,
        downtime: null,
        maintenance: null,
        setup: null,
        releaseOn: "exit",
        resourcePriority: null,
      },
      { kind: "sink", id: id("exit"), disposition: "completed" },
    ],
  };
}

function start(pooled: boolean, walk = false) {
  let done = 0;
  const sim = createCoupledSimulation(line(pooled, walk), {
    seed: 1,
    horizon: 100 * MIN,
    coupling: {
      drivenSources: [id("src")],
      resized: [id("proc"), id("crew")],
      onLeave: () => void done++,
    },
  });
  for (let i = 0; i < 6; i++) sim.inject(id("src"));
  return { sim, done: () => done };
}

describe.each([
  ["processor slots", false, "proc"],
  ["resource pool units", true, "crew"],
])("changing %s during a run", (_, pooled, target) => {
  it("adds capacity at once and drains a drop without cutting work short", () => {
    const { sim, done } = start(pooled);
    const busy = () => sim.occupancy(pooled ? id("crew") : id("proc"));
    sim.setCapacity(id(target), 3, 0);
    sim.runThrough(0);
    expect(busy()).toBe(3);

    // Dropping to 1 at 5 min: the three jobs in progress carry on.
    sim.setCapacity(id(target), 1, 5 * MIN);
    sim.runThrough(5 * MIN);
    expect(busy()).toBe(3);

    // They finish at 10 min; only one of the three waiting starts.
    sim.runThrough(10 * MIN);
    expect([done(), busy()]).toEqual([3, 1]);

    // Raising to 2 at 12 min starts a waiting job in that instant.
    sim.setCapacity(id(target), 2, 12 * MIN);
    sim.runThrough(12 * MIN);
    expect(busy()).toBe(2);

    sim.advanceTo(100 * MIN);
    expect(done()).toBe(6);
  });

  it("reports the most units it had and utilization over the units it had", () => {
    const { sim } = start(pooled);
    sim.setCapacity(id(target), 2, 0);
    sim.advanceTo(100 * MIN);
    const metrics = sim.results("completed").objects[id(target)];
    // Six 10-minute jobs two at a time: 60 busy unit-minutes over 200 unit-minutes.
    expect(metrics?.utilization?.capacity).toBe(2);
    expect(metrics?.utilization?.calendar).toBeCloseTo(60 / 200, 12);
  });

  it("refuses a capacity out of range or in the past", () => {
    const { sim } = start(pooled);
    sim.runThrough(MIN);
    if (!pooled) expect(() => sim.setCapacity(id(target), 0, MIN)).toThrow(/1 to 10000/);
    expect(() => sim.setCapacity(id(target), 10_001, MIN)).toThrow(/to 10000/);
    expect(() => sim.setCapacity(id(target), 2, 0)).toThrow(/before/);
    expect(() => sim.setCapacity(id("buf"), 2, MIN)).toThrow(/not a processor or resource pool/);
  });
});

describe("changing the units of a pool whose units walk", () => {
  it("hires at home, keeps units walking home in use, and retires them as they come free", () => {
    const { sim, done } = start(true, true);
    const crew = () => sim.occupancy(id("crew"));
    // Two units are hired at home at once: three jobs start and their units walk out.
    sim.setCapacity(id("crew"), 3, 0);
    sim.runThrough(0);
    expect(crew()).toBe(3);

    // Dropped to 1 at 5 min: the three keep working (arrived at 2, done at 12).
    sim.setCapacity(id("crew"), 1, 5 * MIN);
    sim.runThrough(12 * MIN);
    expect([done(), crew()]).toEqual([3, 3]);

    // They walk home until 14 min; two are retired there, and the third starts the next job.
    sim.runThrough(13 * MIN);
    expect(crew()).toBe(3);
    sim.runThrough(14 * MIN);
    expect(crew()).toBe(1);

    // Raised to 2 at 15 min: one more unit at home walks out to the fifth job.
    sim.setCapacity(id("crew"), 2, 15 * MIN);
    sim.runThrough(15 * MIN);
    expect(crew()).toBe(2);

    sim.advanceTo(100 * MIN);
    expect(done()).toBe(6);
    expect(sim.results("completed").objects[id("crew")]?.utilization?.capacity).toBe(3);
  });

  it("retires idle units at once, those at home first", () => {
    const { sim, done } = start(true, true);
    sim.setCapacity(id("crew"), 3, 0);
    sim.runThrough(0);
    // Two rounds of three jobs; by 28 min every unit is home and idle.
    sim.runThrough(28 * MIN);
    expect([done(), sim.occupancy(id("crew"))]).toEqual([6, 0]);
    // Dropping to 1 retires two idle units at once: two new jobs run one at a time.
    sim.setCapacity(id("crew"), 1, 30 * MIN);
    sim.runThrough(30 * MIN);
    sim.inject(id("src"));
    sim.inject(id("src"));
    sim.runThrough(30 * MIN);
    expect(sim.occupancy(id("crew"))).toBe(1);
    sim.advanceTo(100 * MIN);
    expect(done()).toBe(8);
  });
});

describe("a pool with no units", () => {
  // Staff who walk in from outside (a movement link) are a pool's units only once they arrive.
  it("starts nothing until a unit arrives, and counts utilization over the units it had", () => {
    const { sim, done } = start(true);
    sim.setCapacity(id("crew"), 0, 0);
    sim.runThrough(19 * MIN);
    expect([done(), sim.occupancy(id("crew"))]).toEqual([0, 0]);
    // One unit from 20 min: the six 10-minute jobs end at 30, 40, ..., 80 min.
    sim.setCapacity(id("crew"), 1, 20 * MIN);
    sim.runThrough(79 * MIN);
    expect(done()).toBe(5);
    sim.advanceTo(100 * MIN);
    expect(done()).toBe(6);
    const u = sim.results("completed").objects[id("crew")]?.utilization;
    // 60 busy unit-minutes over the 80 unit-minutes from 20 to 100 min.
    expect(u?.capacity).toBe(1);
    expect(u?.calendar).toBeCloseTo(60 / 80, 12);
  });

  it("reports no utilization when it never had a unit", () => {
    const { sim, done } = start(true);
    sim.setCapacity(id("crew"), 0, 0);
    sim.advanceTo(100 * MIN);
    expect(done()).toBe(0);
    expect(sim.results("completed").objects[id("crew")]?.utilization?.calendar).toBeNull();
  });

  it("is refused for a processor, which always has a slot", () => {
    const { sim } = start(false);
    expect(() => sim.setCapacity(id("proc"), 0, 0)).toThrow(/1 to 10000/);
  });
});
