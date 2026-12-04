import {
  type FluidMetrics,
  Project,
  type ProjectInput,
  type ReplicationResult,
  type SimSnapshot,
} from "@torvel/contracts";
import { createSimulation } from "@torvel/engine";
import { compile } from "@torvel/model";
import { describe, expect, it } from "vitest";
import { chain, constant, exponential, project, seconds } from "../src/dsl.ts";
import { fluidProductInterface } from "../src/reference/fluid.ts";

// Fluid and bulk beyond the hand-calculated fixtures in src/reference/fluid.ts: conservation
// after every event of a mixed network, observation that never changes a run, product slugs,
// same-instant thresholds, the run errors and validation.

type Objects = NonNullable<ProjectInput["model"]>["objects"];
const L = (value: number) => ({ value, unit: "L" }) as const;
const lps = (value: number) => ({ value, unit: "L/s" }) as const;
const pipe = (id: string, rate: number, extra: object = {}) => ({
  kind: "pipe" as const,
  id,
  name: id,
  maxRate: lps(rate),
  ...extra,
});
const valve = (id: string, rate: number, control: object = { kind: "fixed", opening: 1 }) => ({
  kind: "valve" as const,
  id,
  name: id,
  maxRate: lps(rate),
  control,
});

function simulate(input: ProjectInput, horizonMs: number) {
  const compiled = compile(Project.parse(input));
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.issues));
  return createSimulation(compiled.engineModel, {
    seed: 7,
    horizon: horizonMs,
    warmup: 0,
    traceLimit: 10_000,
  });
}

const errorsOf = (input: ProjectInput) => {
  const compiled = compile(Project.parse(input));
  return compiled.ok ? [] : compiled.issues.filter((i) => i.severity === "error");
};

/**
 * Trucks with random loads discharge into a buffer tank; a random-opening valve and a blender
 * draw from it and from a water supply; bags are filled from the blend. Thresholds switch a
 * valve. Everything that can move fluid moves here.
 */
const MIXED: ProjectInput = project(
  "mixed fluid network",
  {
    entityTypes: [
      { id: "truck", name: "Truck", attributes: { load: { type: "number", default: 0 } } },
      { id: "bag", name: "Bag", attributes: { fill: { type: "number", default: 0 } } },
    ],
    objects: [
      {
        kind: "source",
        id: "trucks",
        name: "Trucks",
        entityType: "truck",
        interarrival: exponential(40),
        assign: [{ attribute: "load", value: { kind: "expression", expr: "uniform(200, 900)" } }],
      },
      {
        kind: "discharger",
        id: "unload",
        name: "Unload",
        amount: { kind: "attribute", attribute: "load", unit: "L" },
        rate: lps(25),
        product: "concentrate",
      },
      { kind: "sink", id: "gone", name: "Gone" },
      pipe("p_in", 30),
      {
        kind: "tank",
        id: "buffer",
        name: "Buffer",
        capacity: L(1500),
        thresholds: [
          { kind: "high", level: L(1200), actions: [{ valve: "v_out", opening: 1 }] },
          { kind: "low", level: L(300), actions: [{ valve: "v_out", opening: 0.2 }] },
        ],
      },
      valve("v_out", 12),
      { kind: "bulkSupply", id: "water", name: "Water", product: "water", rate: lps(40) },
      valve("v_w", 30, { kind: "expression", expr: "uniform(0.3, 1)" }),
      {
        kind: "blender",
        id: "mix",
        name: "Mix",
        product: "drink",
        recipe: [
          { input: "v_out", parts: 1 },
          { input: "v_w", parts: 3 },
        ],
      },
      pipe("p_mix", 50, { line: { volume: L(80), product: "drink" } }),
      { kind: "tank", id: "store", name: "Store", capacity: L(600) },
      pipe("p_fill", 20),
      pipe("p_spill", 5, { priority: -1 }),
      { kind: "bulkDrain", id: "spill", name: "Spill" },
      {
        kind: "source",
        id: "bags",
        name: "Bags",
        entityType: "bag",
        interarrival: exponential(15),
      },
      {
        kind: "filler",
        id: "fill",
        name: "Fill",
        amount: L(120),
        rate: lps(15),
        amountAttribute: "fill",
      },
      { kind: "sink", id: "packed", name: "Packed" },
    ] as Objects,
    connections: [
      ...chain("trucks", "unload", "gone"),
      ...chain("unload", "p_in", "buffer", "v_out", "mix"),
      ...chain("water", "v_w", "mix"),
      ...chain("mix", "p_mix", "store", "p_fill", "fill"),
      ...chain("store", "p_spill", "spill"),
      ...chain("bags", "fill", "packed"),
    ],
  },
  { horizon: seconds(3600) },
);

const viewOf = (s: SimSnapshot, id: string) => s.objects[id as keyof typeof s.objects]?.fluid;

const fluidOf = (r: ReplicationResult, id: string): FluidMetrics => {
  const f = r.objects[id as keyof typeof r.objects]?.fluid;
  if (f === undefined) throw new Error(`no fluid metrics for ${id}`);
  return f;
};

describe("conservation", () => {
  it("balances supplied + discharged against drained + filled + tank contents at every event", () => {
    const sim = simulate(MIXED, 3_600_000);
    let checks = 0;
    let moved = 0;
    while (sim.step()) {
      const r = sim.results();
      const inflow = fluidOf(r, "water").amountOut + fluidOf(r, "unload").amountOut;
      const outflow = fluidOf(r, "spill").amountIn + fluidOf(r, "fill").amountIn;
      const held = ["buffer", "store"].reduce((s, id) => s + (fluidOf(r, id).level?.final ?? 0), 0);
      moved = inflow;
      expect(Math.abs(inflow - outflow - held), `at ${sim.now} ms`).toBeLessThanOrEqual(
        1e-9 * Math.max(1, inflow),
      );
      checks++;
    }
    expect(checks).toBeGreaterThan(100);
    expect(moved).toBeGreaterThan(10_000);
  });

  it("never takes a tank below empty or above capacity", () => {
    const sim = simulate(MIXED, 3_600_000);
    while (sim.step()) {
      const s = sim.snapshot();
      for (const id of ["buffer", "store"]) {
        const f = viewOf(s, id);
        expect(f?.amount).toBeGreaterThanOrEqual(0);
        expect(f?.amount).toBeLessThanOrEqual((f?.capacity ?? 0) * (1 + 1e-12));
      }
    }
  });
});

describe("observation", () => {
  it("gives the same results whether or not a run is watched", () => {
    const quiet = simulate(MIXED, 1_800_000);
    quiet.runToHorizon();
    const watched = simulate(MIXED, 1_800_000);
    for (let t = 997; t < 1_800_000; t += 997) {
      watched.advanceTo(t);
      watched.snapshot();
      watched.results();
    }
    watched.runToHorizon();
    expect(JSON.stringify(watched.results())).toBe(JSON.stringify(quiet.results()));
    expect(JSON.stringify(watched.trace())).toBe(JSON.stringify(quiet.trace()));
  });
});

describe("products", () => {
  it("knows which product is where along a line", () => {
    // At 12 s: 24 L of water has left, so 6 L remain at the outlet, then A's 20 L, then the
    // 4 L of B that entered since 10 s.
    const sim = simulate(fluidProductInterface.project, 40_000);
    sim.advanceTo(12_000);
    const line = viewOf(sim.snapshot(), "line");
    expect(line?.product).toBe("water");
    expect(line?.slugs?.map((s) => s.product)).toEqual(["water", "A", "B"]);
    const shares = line?.slugs?.map((s) => s.share) ?? [];
    expect(shares[0]).toBeCloseTo(6 / 30, 12);
    expect(shares[1]).toBeCloseTo(20 / 30, 12);
    expect(shares[2]).toBeCloseTo(4 / 30, 12);
  });

  it("fails the run with fluid_mixed when a tank holding one product receives another", () => {
    const start = () =>
      simulate(
        project(
          "mixed",
          {
            entityTypes: [],
            objects: [
              { kind: "bulkSupply", id: "juice", name: "Juice", product: "juice" },
              pipe("p", 1),
              { kind: "tank", id: "t", name: "T", capacity: L(50), initial: L(5), product: "milk" },
            ] as Objects,
            connections: chain("juice", "p", "t"),
          },
          { horizon: seconds(10) },
        ),
        10_000,
      );
    expect(() => start().runToHorizon()).toThrow(/holds milk and received juice/);
  });
});

describe("rates", () => {
  it("lets a full tank take what its inputs would send it, so it stays full", () => {
    // A 10 L/s supply feeds a full tank (outflow 6 L/s) and a drain that takes 1 L/s, through
    // two 10 L/s pipes. Proportional sharing would give each pipe 5, but the drain's pipe can use
    // only 1, so the tank's pipe could carry 9: the tank takes 6, its outflow, and stays full.
    const sim = simulate(
      project(
        "full tank",
        {
          entityTypes: [],
          objects: [
            { kind: "bulkSupply", id: "s", name: "S", product: "water", rate: lps(10) },
            pipe("p1", 10),
            pipe("p3", 10),
            {
              kind: "tank",
              id: "f",
              name: "F",
              capacity: L(100),
              initial: L(100),
              product: "water",
            },
            pipe("p2", 6),
            { kind: "bulkDrain", id: "out", name: "Out" },
            { kind: "bulkDrain", id: "k", name: "K", rate: lps(1) },
          ] as Objects,
          connections: [...chain("s", "p1", "f", "p2", "out"), ...chain("s", "p3", "k")],
        },
        { horizon: seconds(100) },
      ),
      100_000,
    );
    sim.runToHorizon();
    const r = sim.results();
    expect(fluidOf(r, "p1").amountIn).toBeCloseTo(600, 9);
    expect(fluidOf(r, "f").level?.final).toBe(100);
    expect(sim.eventCount).toBeLessThan(5);
  });

  it("holds an expression valve's opening between events", () => {
    const sim = simulate(
      project(
        "expression valve",
        {
          entityTypes: [],
          objects: [
            { kind: "bulkSupply", id: "s", name: "S", product: "water" },
            valve("v", 4, { kind: "expression", expr: "0.25" }),
            { kind: "bulkDrain", id: "d", name: "D" },
          ] as Objects,
          connections: chain("s", "v", "d"),
        },
        { horizon: seconds(100) },
      ),
      100_000,
    );
    sim.runToHorizon();
    expect(fluidOf(sim.results(), "d").amountIn).toBeCloseTo(100, 9);
  });

  it("fails the run when an expression valve leaves 0 to 1", () => {
    const start = () =>
      simulate(
        project(
          "bad valve",
          {
            entityTypes: [],
            objects: [
              { kind: "bulkSupply", id: "s", name: "S", product: "water" },
              valve("v", 4, { kind: "expression", expr: "1.5" }),
              { kind: "bulkDrain", id: "d", name: "D" },
            ] as Objects,
            connections: chain("s", "v", "d"),
          },
          { horizon: seconds(10) },
        ),
        10_000,
      );
    expect(() => start().runToHorizon()).toThrow(/from 0 to 1/);
  });
});

describe("same instant", () => {
  it("applies thresholds in object order, so the later tank's action on a valve wins", () => {
    // Both tanks reach 20 L at 10 s (2 L/s each). t1 shuts v_out, then t2 sets it to half:
    // v_out (4 L/s) runs at 2 L/s from 10 s, so the drain gets 20 L by 20 s.
    const sim = simulate(
      project(
        "same instant",
        {
          entityTypes: [],
          objects: [
            { kind: "bulkSupply", id: "s", name: "S", product: "water" },
            pipe("a", 2),
            pipe("b", 2),
            {
              kind: "tank",
              id: "t1",
              name: "T1",
              capacity: L(100),
              thresholds: [
                { kind: "high", level: L(20), actions: [{ valve: "v_out", opening: 0 }] },
              ],
            },
            {
              kind: "tank",
              id: "t2",
              name: "T2",
              capacity: L(100),
              thresholds: [
                { kind: "high", level: L(20), actions: [{ valve: "v_out", opening: 0.5 }] },
              ],
            },
            { kind: "bulkSupply", id: "s2", name: "S2", product: "water" },
            valve("v_out", 4, { kind: "fixed", opening: 0 }),
            { kind: "bulkDrain", id: "d", name: "D" },
          ] as Objects,
          connections: [
            ...chain("s", "a", "t1"),
            ...chain("s", "b", "t2"),
            ...chain("s2", "v_out", "d"),
          ],
        },
        { horizon: seconds(20) },
      ),
      20_000,
    );
    sim.runToHorizon();
    expect(fluidOf(sim.results(), "d").amountIn).toBeCloseTo(20, 9);
    const rows = sim
      .trace()
      ?.entries.filter((e) => e.kind === "threshold" || e.kind === "valve")
      .map((e) => [e.timeMs, e.kind, e.objectId]);
    expect(rows).toEqual([
      [10_000, "threshold", "t1"],
      [10_000, "valve", "v_out"],
      [10_000, "threshold", "t2"],
      [10_000, "valve", "v_out"],
    ]);
  });
});

describe("validation", () => {
  const base = (objects: object[], connections: ReturnType<typeof chain>): ProjectInput =>
    project(
      "v",
      { entityTypes: [], objects: objects as Objects, connections },
      { horizon: seconds(1) },
    );
  const supply = { kind: "bulkSupply", id: "s", name: "S", product: "water" };
  const drain = { kind: "bulkDrain", id: "d", name: "D" };
  const tank = (id: string) => ({ kind: "tank", id, name: id, capacity: L(10) });

  it("needs a pipe or valve between two objects that hold fluid", () => {
    const errors = errorsOf(base([supply, tank("t")], chain("s", "t")));
    expect(errors.map((e) => e.code)).toContain("invalid_fluid");
    expect(errors[0]?.message).toMatch(/put a pipe or valve between them/);
  });

  it("refuses a loop", () => {
    const errors = errorsOf(
      base(
        [supply, tank("t1"), tank("t2"), pipe("a", 1), pipe("b", 1)],
        [...chain("s", "a", "t1", "b", "t2"), { id: "back", from: "t2", to: "a" }],
      ),
    );
    expect(errors.some((e) => /loop/.test(e.message))).toBe(true);
  });

  it("refuses litres and kilograms in one network", () => {
    const errors = errorsOf(
      base(
        [supply, { ...pipe("p", 1), maxRate: { value: 1, unit: "kg/s" } }, tank("t")],
        chain("s", "p", "t"),
      ),
    );
    expect(errors.some((e) => /measures/.test(e.message))).toBe(true);
  });

  it("needs a pipe to lead somewhere", () => {
    const errors = errorsOf(base([supply, pipe("p", 1)], chain("s", "p")));
    expect(errors.some((e) => /has no fluid output/.test(e.message))).toBe(true);
  });

  it("checks a blender's recipe against its inputs", () => {
    const blender = {
      kind: "blender",
      id: "m",
      name: "M",
      product: "x",
      recipe: [
        { input: "a", parts: 1 },
        { input: "zz", parts: 1 },
      ],
    };
    const errors = errorsOf(
      base(
        [supply, pipe("a", 1), blender, pipe("o", 1), drain],
        [...chain("s", "a", "m", "o", "d")],
      ),
    );
    expect(errors.some((e) => /"zz" in its recipe/.test(e.message))).toBe(true);
  });

  it("refuses a threshold that sets an expression valve", () => {
    const errors = errorsOf(
      base(
        [
          supply,
          valve("v", 1, { kind: "expression", expr: "1" }),
          {
            ...tank("t"),
            thresholds: [{ kind: "full", actions: [{ valve: "v", opening: 0 }] }],
          },
        ],
        chain("s", "v", "t"),
      ),
    );
    expect(errors.some((e) => /whose opening is an expression/.test(e.message))).toBe(true);
  });

  it("keeps fluid connections out of the entity flow", () => {
    // A filler's pipe is no entity input: the bags still need their source to reach it.
    const errors = errorsOf(
      project(
        "filler",
        {
          entityTypes: [{ id: "bag", name: "Bag" }],
          objects: [
            supply,
            pipe("p", 1),
            {
              kind: "source",
              id: "src",
              name: "Src",
              entityType: "bag",
              interarrival: constant(1),
            },
            { kind: "filler", id: "f", name: "F", amount: L(1), rate: lps(1) },
            { kind: "sink", id: "out", name: "Out" },
          ] as Objects,
          connections: [...chain("s", "p", "f"), ...chain("src", "f", "out")],
        },
        { horizon: seconds(1) },
      ),
    );
    expect(errors).toEqual([]);
  });
});

/** Cans that take 1 L and give back 5 L into the 10 L tank the filler draws from. */
function cans(relief: { objects: Objects; connections: ReturnType<typeof chain> } | null) {
  return project(
    "fluid deadlock",
    {
      entityTypes: [{ id: "can", name: "Can" }],
      objects: [
        {
          kind: "source",
          id: "src",
          name: "Cans",
          entityType: "can",
          interarrival: constant(1),
          maxArrivals: 50,
        },
        { kind: "queue", id: "q", name: "Queue", capacity: { kind: "unbounded" } },
        {
          kind: "tank",
          id: "t",
          name: "Tank",
          capacity: L(10),
          initial: L(10),
          product: "water",
        },
        pipe("p_in", 10),
        { kind: "filler", id: "fill", name: "Fill", amount: L(1), rate: lps(10) },
        {
          kind: "discharger",
          id: "dump",
          name: "Dump",
          amount: { kind: "fixed", amount: L(5) },
          rate: lps(1),
          product: "water",
        },
        pipe("p_out", 10),
        { kind: "sink", id: "exit", name: "Exit" },
        ...(relief?.objects ?? []),
      ] as Objects,
      connections: [
        ...chain("src", "q", "fill", "dump", "exit"),
        ...chain("t", "p_in", "fill"),
        ...chain("dump", "p_out", "t"),
        ...(relief?.connections ?? []),
      ],
    },
    { horizon: seconds(600) },
  );
}

function runCans(relief: Parameters<typeof cans>[0]) {
  const sim = simulate(cans(relief), 600_000);
  try {
    sim.advanceTo(600_000);
  } catch (e) {
    return { sim, thrown: e as Error & { code?: string } };
  }
  return { sim, thrown: null };
}

describe("deadlock", () => {
  it("names a loop through a stopped fluid: a full tank and a filler waiting on its discharger", () => {
    // The tank fills up; the discharger stops with its can half empty, and the filler holds a
    // full one it cannot pass on. Only the filler taking another can could make room in the
    // tank, so nothing can ever move again.
    const { thrown } = runCans(null);
    expect(thrown?.code).toBe("deadlock");
    expect(thrown?.message).toContain('"fill" waits for "dump"');
    expect(thrown?.message).toContain('"dump" waits for fluid moved by "fill"');
  });

  it("leaves the loop alone while a threshold ahead can still open a way out", () => {
    // The same loop, but a second tank draining at 1 L/s reaches its low level at 50 s and opens
    // a valve from the full tank to a drain: that pending threshold can still move the loop.
    const { sim, thrown } = runCans({
      objects: [
        {
          kind: "valve",
          id: "relief",
          name: "Relief",
          maxRate: lps(10),
          control: { kind: "fixed", opening: 0 },
        },
        { kind: "bulkDrain", id: "spill", name: "Spill" },
        {
          kind: "tank",
          id: "timer",
          name: "Timer",
          capacity: L(100),
          initial: L(100),
          product: "water",
          thresholds: [{ kind: "low", level: L(50), actions: [{ valve: "relief", opening: 1 }] }],
        },
        pipe("p_timer", 1),
        { kind: "bulkDrain", id: "timer_out", name: "Timer out" },
      ] as Objects,
      connections: [...chain("t", "relief", "spill"), ...chain("timer", "p_timer", "timer_out")],
    });
    expect(thrown).toBeNull();
    expect(
      sim.results().objects["exit" as keyof ReturnType<typeof sim.results>["objects"]]?.entered,
    ).toBe(50);
  });
});
