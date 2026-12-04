import type { ProjectInput } from "@torvel/contracts";
import { chain, constant, project, seconds } from "../dsl.ts";
import type { ReferenceFixture } from "../types.ts";

// Fluid and bulk (docs/simulation-semantics.md, "Fluid and bulk"). Every time and amount below
// is worked out by hand. Amounts are litres or kilograms; rates are per second unless named.
// Between two events every rate is constant, so a level moves by (in - out) x time.

type ModelInput = NonNullable<ProjectInput["model"]>;
type Objects = ModelInput["objects"];

const L = (value: number) => ({ value, unit: "L" }) as const;
const kg = (value: number) => ({ value, unit: "kg" }) as const;
const lps = (value: number) => ({ value, unit: "L/s" }) as const;
const kgps = (value: number) => ({ value, unit: "kg/s" }) as const;

const supply = (id: string, product: string, extra: object = {}) => ({
  kind: "bulkSupply" as const,
  id,
  name: id,
  product,
  ...extra,
});
const drain = (id: string, extra: object = {}) => ({
  kind: "bulkDrain" as const,
  id,
  name: id,
  ...extra,
});
const pipe = (id: string, rate: number, extra: object = {}) => ({
  kind: "pipe" as const,
  id,
  name: id,
  maxRate: lps(rate),
  ...extra,
});
const valve = (id: string, rate: number, opening = 1) => ({
  kind: "valve" as const,
  id,
  name: id,
  maxRate: lps(rate),
  control: { kind: "fixed", opening },
});
const tank = (id: string, capacity: number, extra: object = {}) => ({
  kind: "tank" as const,
  id,
  name: id,
  capacity: L(capacity),
  ...extra,
});

const traced = (horizon: number) =>
  ({ horizon: seconds(horizon), trace: { kind: "bounded", maxEntries: 10_000 } }) as const;

const fluidProject = (name: string, model: ModelInput, horizon: number): ProjectInput =>
  project(name, model, traced(horizon));

/**
 * Filling: an unlimited supply feeds T1 (60 L) through a 2 L/s pipe; T1 drains through a
 * 1 L/s pipe. Net +1 L/s, so T1 is full at 60 s; from then on it takes only what leaves, 1 L/s.
 * Over 100 s the drain takes 100 L and the supply gives 2 x 60 + 1 x 40 = 160 L. T1's mean level
 * is (30 x 60 + 60 x 40) / 100 = 42 L.
 * Draining: T2 starts with 45 L of water and drains through a 1.5 L/s pipe: empty at 30 s.
 */
const fluidFillAndDrain: ReferenceFixture = {
  id: "fluid-fill-and-drain",
  title: "A tank fills at in minus out and drains at out, at exact times",
  kind: "deterministic",
  project: fluidProject(
    "fill and drain",
    {
      entityTypes: [],
      objects: [
        supply("water", "water"),
        pipe("p_in", 2),
        tank("t1", 60, { thresholds: [{ kind: "full" }] }),
        pipe("p_out", 1),
        drain("d1"),
        tank("t2", 45, { initial: L(45), product: "water", thresholds: [{ kind: "empty" }] }),
        pipe("p_t2", 1.5),
        drain("d2"),
      ] as Objects,
      connections: [...chain("water", "p_in", "t1", "p_out", "d1"), ...chain("t2", "p_t2", "d2")],
    },
    100,
  ),
  expected: {
    objects: {
      water: { fluid: { amountOut: 160 } },
      t1: { fluid: { amountIn: 160, amountOut: 100, finalLevel: 60, meanLevel: 42, maxLevel: 60 } },
      d1: { fluid: { amountIn: 100, byProduct: { water: 100 } } },
      t2: { fluid: { amountOut: 45, finalLevel: 0, meanLevel: (22.5 * 30) / 100 } },
      d2: { fluid: { amountIn: 45 } },
    },
    trace: {
      kinds: ["threshold"],
      rows: [
        [30_000, "threshold", "t2", null],
        [60_000, "threshold", "t1", null],
      ],
    },
  },
};

/**
 * A 3 L/s inlet valve fills a 100 L tank that drains at 1 L/s: +2 L/s while open, -1 L/s
 * while shut. The high threshold at 80 L shuts the valve and the low one at 20 L opens it.
 * 0 to 80 L takes 40 s; 80 down to 20 takes 60 s (100 s); 20 up to 80 takes 30 s (130 s);
 * down again at 190 s; up at 220 s. At 240 s the level is 80 - 20 = 60 L. The valve was open
 * 40 + 30 + 30 = 100 s, so the supply gave 300 L, and the drain took 240 L.
 */
const fluidThresholdValve: ReferenceFixture = {
  id: "fluid-threshold-valve",
  title: "Level thresholds open and close a valve at the exact crossing times",
  kind: "deterministic",
  project: fluidProject(
    "threshold valve",
    {
      entityTypes: [],
      objects: [
        supply("water", "water"),
        valve("v_in", 3),
        tank("t", 100, {
          thresholds: [
            { kind: "high", level: L(80), actions: [{ valve: "v_in", opening: 0 }] },
            { kind: "low", level: L(20), actions: [{ valve: "v_in", opening: 1 }] },
          ],
        }),
        pipe("p_out", 1),
        drain("d"),
      ] as Objects,
      connections: chain("water", "v_in", "t", "p_out", "d"),
    },
    240,
  ),
  expected: {
    objects: {
      water: { fluid: { amountOut: 300 } },
      t: { fluid: { finalLevel: 60, maxLevel: 80 } },
      d: { fluid: { amountIn: 240 } },
    },
    trace: {
      kinds: ["threshold", "valve"],
      rows: [
        [40_000, "threshold", "t", null],
        [40_000, "valve", "v_in", null],
        [100_000, "threshold", "t", null],
        [100_000, "valve", "v_in", null],
        [130_000, "threshold", "t", null],
        [130_000, "valve", "v_in", null],
        [190_000, "threshold", "t", null],
        [190_000, "valve", "v_in", null],
        [220_000, "threshold", "t", null],
        [220_000, "valve", "v_in", null],
      ],
    },
  },
};

/**
 * Sharing a bottleneck, three separate networks over 100 s, each a 6 L/s supply split in two:
 * - a (4 L/s) and b (8 L/s), same priority: each gets the same fraction λ of its max rate,
 *   4λ + 8λ = 6, λ = 1/2: 2 and 4 L/s, so 200 and 400 L.
 * - c (4 L/s, priority 1) before d (8 L/s): c takes its 4, d the 2 left: 400 and 200 L.
 * - e (4 L/s) into a drain that takes 1 L/s, f (8 L/s): e is held to 1, f gets the other 5:
 *   100 and 500 L.
 */
const fluidBottleneckSharing: ReferenceFixture = {
  id: "fluid-bottleneck-sharing",
  title: "A short supply is shared by priority, then in proportion to max rate",
  kind: "deterministic",
  project: fluidProject(
    "bottleneck sharing",
    {
      entityTypes: [],
      objects: [
        supply("s1", "water", { rate: lps(6) }),
        pipe("a", 4),
        pipe("b", 8),
        drain("da"),
        drain("db"),
        supply("s2", "water", { rate: lps(6) }),
        pipe("c", 4, { priority: 1 }),
        pipe("d", 8),
        drain("dc"),
        drain("dd"),
        supply("s3", "water", { rate: lps(6) }),
        pipe("e", 4),
        pipe("f", 8),
        drain("de", { rate: lps(1) }),
        drain("df"),
      ] as Objects,
      connections: [
        ...chain("s1", "a", "da"),
        ...chain("s1", "b", "db"),
        ...chain("s2", "c", "dc"),
        ...chain("s2", "d", "dd"),
        ...chain("s3", "e", "de"),
        ...chain("s3", "f", "df"),
      ],
    },
    100,
  ),
  expected: {
    objects: {
      da: { fluid: { amountIn: 200 } },
      db: { fluid: { amountIn: 400 } },
      dc: { fluid: { amountIn: 400 } },
      dd: { fluid: { amountIn: 200 } },
      de: { fluid: { amountIn: 100 } },
      df: { fluid: { amountIn: 500 } },
      s3: { fluid: { amountOut: 600 } },
    },
  },
};

/**
 * Two tanks on a 3 L/s supply, A (60 L) through a priority-1 pipe, B (100 L) through a
 * priority-0 pipe, both 2 L/s. A gets 2 and B the 1 left until A is full at 60 / 2 = 30 s;
 * B then holds 30 L and gets 2 L/s, full after another 70 / 2 = 35 s, at 65 s. The supply
 * gave 3 x 30 + 2 x 35 = 160 L = 60 + 100.
 */
const fluidTwoTankPriority: ReferenceFixture = {
  id: "fluid-two-tank-priority",
  title: "The priority tank fills first; the other takes what is left, then all of it",
  kind: "deterministic",
  project: fluidProject(
    "two tank priority",
    {
      entityTypes: [],
      objects: [
        supply("s", "water", { rate: lps(3) }),
        pipe("p_a", 2, { priority: 1 }),
        pipe("p_b", 2),
        tank("a", 60, { thresholds: [{ kind: "full" }] }),
        tank("b", 100, { thresholds: [{ kind: "full" }] }),
      ] as Objects,
      connections: [...chain("s", "p_a", "a"), ...chain("s", "p_b", "b")],
    },
    80,
  ),
  expected: {
    objects: {
      s: { fluid: { amountOut: 160 } },
      a: { fluid: { finalLevel: 60 } },
      b: { fluid: { finalLevel: 100, meanLevel: (15 * 30 + 65 * 35 + 100 * 15) / 80 } },
    },
    trace: {
      kinds: ["threshold"],
      rows: [
        [30_000, "threshold", "a", null],
        [65_000, "threshold", "b", null],
      ],
    },
  },
};

/**
 * Batches in one line. Tank ta holds 20 L of A, tank tb 40 L of B; both feed a pipe that
 * holds 30 L and starts full of water, at 2 L/s; tb's valve starts shut. A pushes water out
 * of the far end from 0 s; ta is empty at 10 s and its empty threshold opens tb's valve, so B
 * follows A without a gap. The drain receives water until 15 s (30 L), A until 25 s (20 L),
 * then B until tb is empty at 30 s (10 L); the other 30 L of B stay in the line.
 */
export const fluidProductInterface: ReferenceFixture = {
  id: "fluid-product-interface",
  title: "Product batches travel through a line in order, plug flow",
  kind: "deterministic",
  project: fluidProject(
    "product interface",
    {
      entityTypes: [],
      objects: [
        tank("ta", 20, {
          initial: L(20),
          product: "A",
          thresholds: [{ kind: "empty", actions: [{ valve: "v_b", opening: 1 }] }],
        }),
        tank("tb", 40, { initial: L(40), product: "B", thresholds: [{ kind: "empty" }] }),
        valve("v_a", 2),
        valve("v_b", 2, 0),
        pipe("line", 2, { line: { volume: L(30), product: "water" } }),
        drain("d"),
      ] as Objects,
      connections: [
        ...chain("ta", "v_a", "line"),
        ...chain("tb", "v_b", "line"),
        ...chain("line", "d"),
      ],
    },
    40,
  ),
  expected: {
    objects: { d: { fluid: { amountIn: 60, byProduct: { water: 30, A: 20, B: 10 } } } },
    trace: {
      kinds: ["threshold", "valve"],
      rows: [
        [10_000, "threshold", "ta", null],
        [10_000, "valve", "v_b", null],
        [30_000, "threshold", "tb", null],
      ],
    },
  },
};

/**
 * Bags filled from a silo. The silo holds 5,000 kg of grain and feeds a filler through a
 * 10 kg/s pipe; the filler fills each bag with 1,000 kg at up to 20 kg/s, so the pipe binds:
 * 100 s a bag. Bags arrive every 10 s and wait their turn. Bag n is full at 100(n + 1) s; the
 * silo is empty with the fifth, at 500 s, so the sixth waits in the filler, starved.
 */
const fluidBulkFill: ReferenceFixture = {
  id: "fluid-bulk-fill",
  title: "A filler fills each entity from a silo at the rate the pipe allows",
  kind: "deterministic",
  project: project(
    "bulk fill",
    {
      entityTypes: [
        {
          id: "bag",
          name: "Bag",
          attributes: {
            fill: { type: "number", default: 0 },
            grade: { type: "string", default: "" },
          },
        },
      ],
      objects: [
        {
          kind: "source",
          id: "bags",
          name: "Bags",
          entityType: "bag",
          interarrival: constant(10),
          maxArrivals: 8,
        },
        {
          kind: "tank",
          id: "silo",
          name: "Silo",
          capacity: kg(5000),
          initial: kg(5000),
          product: "grain",
        },
        { kind: "pipe", id: "chute", name: "Chute", maxRate: kgps(10) },
        {
          kind: "filler",
          id: "fill",
          name: "Fill",
          amount: { value: 1, unit: "t" },
          rate: kgps(20),
          amountAttribute: "fill",
          productAttribute: "grade",
        },
        { kind: "sink", id: "out", name: "Out" },
      ] as Objects,
      connections: [...chain("bags", "fill", "out"), ...chain("silo", "chute", "fill")],
    },
    traced(600),
  ),
  expected: {
    completions: 5,
    objects: {
      fill: { entered: 6, exited: 5, fluid: { amountIn: 5000, byProduct: { grain: 5000 } } },
      silo: { fluid: { finalLevel: 0, amountOut: 5000 } },
    },
    trace: {
      kinds: ["finish"],
      rows: [
        [100_000, "finish", "fill", 0],
        [200_000, "finish", "fill", 1],
        [300_000, "finish", "fill", 2],
        [400_000, "finish", "fill", 3],
        [500_000, "finish", "fill", 4],
      ],
    },
  },
};

/**
 * Trucks discharged into a tank. A truck every 60 s (three) carries `load` = 2,000 kg; the
 * discharger empties at 50 kg/s into a 100 kg/s pipe: 40 s a truck, done at 40, 100 and 160 s.
 * The tank ends with 6,000 kg.
 */
const fluidDischarge: ReferenceFixture = {
  id: "fluid-discharge",
  title: "A discharger empties each entity's amount into a tank",
  kind: "deterministic",
  project: project(
    "discharge",
    {
      entityTypes: [
        { id: "truck", name: "Truck", attributes: { load: { type: "number", default: 0 } } },
      ],
      objects: [
        {
          kind: "source",
          id: "trucks",
          name: "Trucks",
          entityType: "truck",
          interarrival: constant(60),
          maxArrivals: 3,
          assign: [{ attribute: "load", value: { kind: "fixed", value: 2000 } }],
        },
        {
          kind: "discharger",
          id: "unload",
          name: "Unload",
          amount: { kind: "attribute", attribute: "load", unit: "kg" },
          rate: kgps(50),
          product: "grain",
        },
        { kind: "pipe", id: "feed", name: "Feed", maxRate: kgps(100) },
        { kind: "tank", id: "bin", name: "Bin", capacity: kg(10_000) },
        { kind: "sink", id: "away", name: "Away" },
      ] as Objects,
      connections: [...chain("trucks", "unload", "away"), ...chain("unload", "feed", "bin")],
    },
    traced(200),
  ),
  expected: {
    completions: 3,
    objects: { bin: { fluid: { finalLevel: 6000, amountIn: 6000 } } },
    trace: {
      kinds: ["finish"],
      rows: [
        [40_000, "finish", "unload", 0],
        [100_000, "finish", "unload", 1],
        [160_000, "finish", "unload", 2],
      ],
    },
  },
};

/**
 * A blender makes juice from water and syrup, 3 parts to 1, at up to 8 L/s: 6 L/s of water and
 * 2 of syrup. The 400 L tank it fills is full at 50 s and everything stops. Over 60 s the water
 * supply gives 300 L and the syrup 100 L.
 */
const fluidBlender: ReferenceFixture = {
  id: "fluid-blender",
  title: "A blender draws its inputs in recipe ratio",
  kind: "deterministic",
  project: fluidProject(
    "blender",
    {
      entityTypes: [],
      objects: [
        supply("water", "water"),
        supply("syrup", "syrup"),
        pipe("p_w", 10),
        pipe("p_s", 10),
        {
          kind: "blender",
          id: "mix",
          name: "Mix",
          product: "juice",
          recipe: [
            { input: "p_w", parts: 3 },
            { input: "p_s", parts: 1 },
          ],
          maxRate: lps(8),
        },
        pipe("p_out", 20),
        tank("juice", 400, { thresholds: [{ kind: "full" }] }),
      ] as Objects,
      connections: [
        ...chain("water", "p_w", "mix"),
        ...chain("syrup", "p_s", "mix"),
        ...chain("mix", "p_out", "juice"),
      ],
    },
    60,
  ),
  expected: {
    objects: {
      water: { fluid: { amountOut: 300 } },
      syrup: { fluid: { amountOut: 100 } },
      juice: { fluid: { finalLevel: 400 } },
    },
    trace: { kinds: ["threshold"], rows: [[50_000, "threshold", "juice", null]] },
  },
};

export const FLUID_FIXTURES: readonly ReferenceFixture[] = [
  fluidFillAndDrain,
  fluidThresholdValve,
  fluidBottleneckSharing,
  fluidTwoTankPriority,
  fluidProductInterface,
  fluidBulkFill,
  fluidDischarge,
  fluidBlender,
];
