import { Movement, type ObjectId, Project, type ProjectInput } from "@torvel/contracts";
import { planRun } from "@torvel/model";
import { describe, expect, it } from "vitest";
import { HybridModel, type HybridModelInput, prepareHybrid, runHybridModel } from "../src/index.ts";

const link = (from: string, to: string) => ({ id: `c_${from}_${to}`, from, to });
const id = (s: string) => s as ObjectId;

function plan(project: ProjectInput) {
  const planned = planRun(Project.parse(project));
  if (!planned.ok) throw new Error(JSON.stringify(planned.issues));
  return planned.plan;
}

function prepare(project: ProjectInput, input: HybridModelInput, movement: Movement) {
  const p = plan(project);
  return {
    p,
    prepared: prepareHybrid(HybridModel.parse(input), p.engineModel, p.settings.horizon, movement),
  };
}

function run(project: ProjectInput, input: HybridModelInput, movement: Movement, seed = 1) {
  const { p, prepared } = prepare(project, input, movement);
  if (!prepared.ok) throw new Error(JSON.stringify(prepared.issues));
  return runHybridModel(prepared.prepared, { seed, horizon: p.settings.horizon });
}

const issuesOf = (project: ProjectInput, input: HybridModelInput, movement: Movement) => {
  const { prepared } = prepare(project, input, movement);
  return prepared.ok ? [] : prepared.issues.map((i) => `${i.path}: ${i.message}`);
};

// ------------------------------------------------------------------ a site entrance

/**
 * Lorries 10 m long at a steady 10 m/s on 110 m straight roads, one every minute. A lorry
 * enters with its front 10 m in and moves 1 m a 100 ms step, so it leaves exactly 10 s
 * after it was sent.
 */
const LORRY = { id: "lorry", length: 10, v0: 10, T: 1, s0: 2, a: 1, b: 1.5, politeness: 0 };
const road = (rid: string, y: number) => ({
  id: rid,
  points: [
    [0, y],
    [110, y],
  ] as [number, number][],
  speedLimit: 10,
});
const roads = Movement.parse({
  traffic: {
    roads: [road("in", 0), road("out", 20)],
    vehicleTypes: [LORRY],
    sources: [
      {
        id: "arriving",
        perHour: 60,
        headway: "regular",
        routes: [{ roads: ["in"] }],
        mix: [{ type: "lorry", weight: 1 }],
      },
      {
        id: "leaving",
        perHour: 1,
        routes: [{ roads: ["out"] }],
        mix: [{ type: "lorry", weight: 1 }],
      },
    ],
  },
});

/** Lorries unload one at a time for 5 minutes at the dock, then drive away. One hour. */
const dock: ProjectInput = {
  schemaVersion: 1,
  name: "dock",
  model: {
    entityTypes: [{ id: "truck", name: "Truck" }],
    objects: [
      {
        kind: "source",
        id: "gate",
        name: "Gate",
        entityType: "truck",
        interarrival: { kind: "constant", value: 1, unit: "h" },
      },
      { kind: "queue", id: "yard", name: "Yard", capacity: { kind: "unbounded" } },
      {
        kind: "processor",
        id: "unload",
        name: "Unload",
        processTime: { kind: "constant", value: 5, unit: "min" },
      },
      { kind: "sink", id: "away", name: "Away" },
    ],
    connections: [link("gate", "yard"), link("yard", "unload"), link("unload", "away")],
  },
  runSettings: { horizon: { value: 1, unit: "h" } },
};

const trucks: HybridModelInput = {
  couplings: [
    { kind: "vehicleArrivals", road: "in", source: "gate" },
    { kind: "vehicleDepartures", sink: "away", vehicles: "leaving" },
  ],
};

describe("trucks through traffic and the dock", () => {
  it("delivers each lorry at the instant it leaves the road and sends one away per unloaded truck", () => {
    const r = run(dock, trucks, roads);
    // Lorries sent at 0, 60, ..., 3540 s reach the dock 10 s later: 60 in the hour.
    expect(r.driven).toEqual({ gate: 60 });
    expect(r.movement?.delivered).toEqual({ in: 60 });
    // Unloading one at a time from 10 s: done at 310, 610, ..., 3310 s, eleven trucks.
    expect(r.process.system.completions).toBe(11);
    expect(r.movement?.sent).toEqual({ leaving: 11 });
    // Each leaves the site 10 s after it was unloaded (3320 s at the latest), so every
    // lorry sent in the hour has left: 60 in and 11 out.
    expect(r.movement?.traffic?.entered).toBe(71);
    expect(r.movement?.traffic?.exited).toBe(71);
    // The source that only answers the dock made no arrivals of its own.
    expect(r.movement?.traffic?.sources.find((s) => s.id === "leaving")?.maxWaiting).toBe(1);
  });

  it("gives the same run for the same seed", () => {
    expect(run(dock, trucks, roads, 7)).toEqual(run(dock, trucks, roads, 7));
  });
});

// ------------------------------------------------------------------ a ticket desk

/** A 20 × 10 m hall: walkers appear on the left, queue for a two-server desk, leave right. */
const hall = (arrivals: { kind: "batch"; count: number }): Movement =>
  Movement.parse({
    pedestrians: {
      walls: [
        [
          [0, 0],
          [20, 0],
          [20, 10],
          [0, 10],
          [0, 0],
        ],
      ],
      areas: [
        {
          id: "desk",
          kind: "service",
          polygon: [
            [8, 3],
            [12, 3],
            [12, 7],
            [8, 7],
          ],
          servers: [
            [11, 4],
            [11, 6],
          ],
          queue: { head: [9, 5], toward: [5, 5], spacing: 0.6 },
          serviceTime: { kind: "constant", value: 1, unit: "s" },
        },
        {
          id: "out",
          kind: "exit",
          polygon: [
            [18, 1],
            [19.5, 1],
            [19.5, 9],
            [18, 9],
          ],
        },
      ],
      sources: [
        {
          id: "crowd",
          polygon: [
            [0.5, 1],
            [3, 1],
            [3, 9],
            [0.5, 9],
          ],
          arrivals,
          route: ["desk", "out"],
        },
      ],
    },
  });

/** One clerk serves each walker for 30 s through Seize, Delay and Release. Ten minutes. */
const tickets: ProjectInput = {
  schemaVersion: 1,
  name: "tickets",
  model: {
    entityTypes: [{ id: "visitor", name: "Visitor" }],
    objects: [
      {
        kind: "source",
        id: "at_desk",
        name: "At desk",
        entityType: "visitor",
        interarrival: { kind: "constant", value: 1, unit: "h" },
      },
      { kind: "resourcePool", id: "clerk", name: "Clerk", capacity: 1 },
      {
        kind: "seize",
        id: "take",
        name: "Take clerk",
        resourceSets: [[{ pool: "clerk", quantity: 1 }]],
      },
      {
        kind: "delay",
        id: "serve",
        name: "Serve",
        duration: { kind: "constant", value: 30, unit: "s" },
        capacity: { kind: "unbounded" },
      },
      { kind: "release", id: "free", name: "Free clerk" },
      { kind: "sink", id: "done", name: "Done" },
    ],
    connections: [
      link("at_desk", "take"),
      link("take", "serve"),
      link("serve", "free"),
      link("free", "done"),
    ],
  },
  runSettings: { horizon: { value: 10, unit: "min" } },
};

describe("walkers served by a process resource", () => {
  it("holds each walker at the desk while the process serves it with the clerk", () => {
    const r = run(
      tickets,
      { couplings: [{ kind: "walkerService", area: "desk", source: "at_desk" }] },
      hall({ kind: "batch", count: 3 }),
    );
    expect(r.movement?.served).toEqual({ desk: 3 });
    expect(r.driven).toEqual({ at_desk: 3 });
    expect(r.process.system.completions).toBe(3);
    // One clerk, 30 s each: exactly 90 busy unit-seconds, though the desk has two servers.
    expect(r.process.objects[id("clerk")]?.utilization?.busyUnitSeconds).toBeCloseTo(90, 9);
    const walkers = r.movement?.pedestrians;
    expect(walkers?.exited).toBe(3);
    // The third waits for the clerk behind the first two: at least 90 s from the start.
    expect(walkers?.travelTimeS.max).toBeGreaterThanOrEqual(90);
  });
});

// ------------------------------------------------------------------ a shift change

/** Jobs every minute need one crew member for 2 minutes; the crew walks in. Ten minutes. */
const crewed: ProjectInput = {
  schemaVersion: 1,
  name: "crewed",
  model: {
    entityTypes: [{ id: "job", name: "Job" }],
    objects: [
      {
        kind: "source",
        id: "jobs",
        name: "Jobs",
        entityType: "job",
        interarrival: { kind: "constant", value: 1, unit: "min" },
      },
      { kind: "queue", id: "wait", name: "Wait", capacity: { kind: "unbounded" } },
      { kind: "resourcePool", id: "crew", name: "Crew", capacity: 5 },
      {
        kind: "processor",
        id: "work",
        name: "Work",
        capacity: 10,
        processTime: { kind: "constant", value: 2, unit: "min" },
        resources: [{ pool: "crew", quantity: 1 }],
      },
      { kind: "sink", id: "done", name: "Done" },
    ],
    connections: [link("jobs", "wait"), link("wait", "work"), link("work", "done")],
  },
  runSettings: { horizon: { value: 10, unit: "min" } },
};

const shift: HybridModelInput = {
  couplings: [{ kind: "walkerStaff", walkers: "crowd", pool: "crew" }],
};
/** The hall without the desk: two walkers cross it to the exit. */
const shiftHall: Movement = (() => {
  const m = hall({ kind: "batch", count: 2 }).pedestrians;
  if (m === undefined) throw new Error("the hall draws walkers");
  return {
    pedestrians: {
      ...m,
      areas: m.areas.filter((a) => a.id === "out"),
      sources: m.sources.map((s) => ({ ...s, route: ["out"] })),
    },
  };
})();

describe("walkers as a pool's units arriving for their shift", () => {
  it("gives the pool one unit as each walker arrives, and none before", () => {
    const r = run(crewed, shift, shiftHall);
    const walkers = r.movement?.pedestrians;
    expect(walkers?.exited).toBe(2);
    expect(r.movement?.staff).toEqual({ crew: 2 });
    const u = r.process.objects[id("crew")]?.utilization;
    expect(u?.capacity).toBe(2);
    // Both walkers start at 0, so their arrival times sum to twice the mean trip; the pool
    // then has (600 − t1) + (600 − t2) unit-seconds.
    const unitSeconds = 2 * 600 - 2 * (walkers?.travelTimeS.mean ?? 0);
    const busy = u?.busyUnitSeconds ?? 0;
    expect(busy / (u?.calendar ?? 1)).toBeCloseTo(unitSeconds, 2);
    // Nobody worked before the first walker arrived.
    expect(r.process.system.completions).toBeLessThan(10);
  });
});

// ------------------------------------------------------------------ nothing linked

describe("a drawing nothing links to", () => {
  it("leaves the process run exactly as it was", () => {
    const plain = run(dock, { couplings: [] }, {});
    const drawn = run(dock, { couplings: [] }, roads);
    expect(drawn).toEqual(plain);
    expect(drawn.movement).toBeNull();
  });
});

describe("checking movement couplings", () => {
  it("names what is missing or wrong", () => {
    expect(issuesOf(dock, trucks, {})).toEqual(["traffic: the project draws no roads"]);
    expect(
      issuesOf(
        dock,
        { couplings: [{ kind: "vehicleArrivals", road: "nowhere", source: "gate" }] },
        roads,
      ),
    ).toEqual(["couplings.0.road: no vehicle route ends on the road nowhere"]);
    expect(
      issuesOf(
        tickets,
        { couplings: [{ kind: "walkerService", area: "out", source: "at_desk" }] },
        hall({ kind: "batch", count: 1 }),
      ),
    ).toEqual(["couplings.0.area: out is not a drawn service area"]);
    expect(
      issuesOf(
        crewed,
        { couplings: [{ kind: "walkerStaff", walkers: "crowd", pool: "work" }] },
        shiftHall,
      ),
    ).toEqual(["couplings.0.pool: work is not a resource pool without movement"]);
    expect(
      issuesOf(
        dock,
        { couplings: [{ kind: "vehicleDepartures", sink: "yard", vehicles: "leaving" }] },
        roads,
      ),
    ).toEqual(["couplings.0.sink: yard is not a sink of the process model"]);
  });

  it("refuses a run that is not a whole number of steps", () => {
    const short = { ...dock, runSettings: { horizon: { value: 90.05, unit: "s" as const } } };
    expect(issuesOf(short, trucks, roads)).toEqual([
      "traffic: the run is not a whole number of 100 ms steps",
    ]);
  });
});
