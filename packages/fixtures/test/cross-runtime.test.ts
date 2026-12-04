import { createHash } from "node:crypto";
import { Layout, Project, type ProjectInput } from "@torvel/contracts";
import { executeRun, planRun } from "@torvel/model";
import { describe, expect, it } from "vitest";
import { exponential } from "../src/dsl.ts";
import { FLUID_NETWORK, loadSample, REFERENCE_FIXTURES, type SampleName } from "../src/index.ts";

// Same seed ⇒ same bits, on Node (V8) and Bun (JavaScriptCore) alike. CI runs
// the suite under both runtimes, so a golden that only one of them produces
// fails there. Update a golden only for an intended engine or sample change. Last update:
// station states gained `setup` (every processor's `states` carries `"setup": 0`) and object
// metrics gained `timedOut` (every object carries `"timedOut": 0`); with those two keys removed
// all four samples hash to the previous goldens (e2081e81…, b93ee981…, c29c874e…, fdec082a…),
// bit for bit. Then shift-change gained its crew pool (pool_crew, 4 units, one per Assembly
// job, so the walkers arriving for the shift can staff it in a hybrid run): its outcomes gain
// that pool's metrics, and its headline KPIs (golden/shift-change.json) did not move. The
// test below strips the pool and reproduces the golden from before it.
const GOLDEN: Record<SampleName, string> = {
  "production-line": "ddf66cbcf1f340477d293dfb1ea0cf495ef666d9b85973cdb5a8e0ca3c4511ba",
  warehouse: "23c0ccc110e7e0d515db1d1fe59ebb15d20ce14686f40af5da732933b953350f",
  "shift-change": "1ec0c8fbff106f1d23d29631676721b4f9087509baf366cbcd9022c8650697ae",
  "site-entrance": "9d82bad4b7fcc256ef71da6a17d4530a019ded66459aee309ac1bc2fb87c6119",
  "demand-line": "92c4c4c90439a53a2013bc61b2cc6afe562a72a6e9560d1b06f101d5ba4116b1",
};

function goldenHash(project: Project, layout?: Layout): string {
  const planned = planRun(project, {
    scenario: "baseline",
    ...(layout ? { layout } : {}),
    settings: {
      ...project.runSettings,
      replications: 5,
      seedPolicy: { kind: "sequential", baseSeed: 42 },
    },
  });
  if (!planned.ok) throw new Error(JSON.stringify(planned.issues));
  const outcomes = JSON.stringify(executeRun(planned.plan).outcomes);
  return createHash("sha256").update(outcomes).digest("hex");
}

describe.each(Object.keys(GOLDEN) as SampleName[])("sample %s", (name) => {
  it("reproduces the golden replications for seed 42", () => {
    expect(goldenHash(loadSample(name).project)).toBe(GOLDEN[name]);
  });
});

it("shift-change without its crew link reproduces the golden from before the link", () => {
  const { project } = loadSample("shift-change");
  const unlinked: Project = {
    ...project,
    model: {
      ...project.model,
      objects: project.model.objects
        .filter((object) => object.id !== "pool_crew")
        .map((object) =>
          object.id === "proc_assembly" && object.kind === "processor"
            ? { ...object, resources: [] }
            : object,
        ),
    },
  };
  expect(goldenHash(unlinked)).toBe(
    "4b2c76b9bc88e9702d90c495530e3091c5bb90a7eff158dd8defc1f6201bf6b6",
  );
});

// Wave 2: rate-table arrivals (thinning) and expressions with random draws, seed 42.
const STOCHASTIC_EXPRESSIONS: ProjectInput = {
  schemaVersion: 1,
  name: "expression draws",
  model: {
    entityTypes: [{ id: "part", name: "Part", attributes: { w: { type: "number", default: 0 } } }],
    objects: [
      {
        kind: "source",
        id: "src",
        name: "Source",
        entityType: "part",
        interarrival: { kind: "exponential", mean: 1, unit: "s" },
      },
      {
        kind: "assign",
        id: "weigh",
        name: "Weigh",
        assign: [{ attribute: "w", value: { kind: "expression", expr: "uniform(1, 3)" } }],
      },
      { kind: "queue", id: "q", name: "Queue", capacity: { kind: "unbounded" } },
      {
        kind: "processor",
        id: "p",
        name: "Station",
        processTime: {
          kind: "expression",
          expr: "w * 0.2 s + triangular(0.1, 0.2, 0.4) * 1 s",
          unit: "s",
        },
      },
      {
        kind: "router",
        id: "r",
        name: "Heavy?",
        rule: { kind: "condition", cases: [{ when: "w > 2", to: "heavy" }], default: "light" },
      },
      { kind: "sink", id: "heavy", name: "Heavy" },
      { kind: "sink", id: "light", name: "Light" },
    ],
    connections: [
      { id: "c1", from: "src", to: "weigh" },
      { id: "c2", from: "weigh", to: "q" },
      { id: "c3", from: "q", to: "p" },
      { id: "c4", from: "p", to: "r" },
      { id: "c5", from: "r", to: "heavy" },
      { id: "c6", from: "r", to: "light" },
    ],
  },
  runSettings: { horizon: { value: 2, unit: "h" } },
};

const nhpp = REFERENCE_FIXTURES.find((f) => f.id === "nhpp-rate-table")?.project;

it.each([
  ["rate-table arrivals", nhpp, "b44a331af3e50ae61d5a05e518b571be5b350c78ffe018bf85ca2e7b3e6cbfa1"],
  [
    "expression draws",
    STOCHASTIC_EXPRESSIONS,
    "1a3f93b2a654bc6bc8b23f080d203fabf2693300b9b80621993e19ed3270c090",
  ],
])("%s reproduce their golden replications for seed 42", (_name, input, golden) => {
  const project = Project.parse(input);
  const horizon = { value: 24, unit: "h" } as const;
  expect(goldenHash({ ...project, runSettings: { ...project.runSettings, horizon } })).toBe(golden);
});

// Walkers on a two-level network (an aisle, a lift, a mezzanine aisle) with random arrivals and
// work: the route and the lift's own speed feed every walk, so a router that differs between
// runtimes changes this hash.
it("a network run on two levels reproduces its golden", () => {
  const fixture = REFERENCE_FIXTURES.find((f) => f.id === "lift-to-mezzanine");
  if (!fixture?.layout) throw new Error("the lift-to-mezzanine fixture is missing");
  const base = Project.parse(fixture.project);
  const project: Project = {
    ...base,
    model: {
      ...base.model,
      objects: base.model.objects.map((o) => {
        if (o.kind === "source") return { ...o, interarrival: exponential(300) };
        if (o.kind === "processor") return { ...o, processTime: exponential(120) };
        if (o.kind === "resourcePool") return { ...o, capacity: 2 };
        return o;
      }),
    },
    runSettings: { ...base.runSettings, horizon: { value: 8, unit: "h" } },
  };
  expect(goldenHash(project, Layout.parse(fixture.layout))).toBe(
    "1b5fb22d018cd81a8b7b6159c7700029a6d84a8a991befc23472f07c15ddb2ac",
  );
});

// Wave 7: a conveyor network with random arrivals, a drawn curved belt, a station timed by an
// expression, a merge, and a turntable diverting by a drawn weight. Belt positions are integer
// ticks and a drawn length needs only multiplication by pi, so the hash is the same anywhere.
const CONVEYORS: ProjectInput = {
  schemaVersion: 1,
  name: "conveyor network",
  model: {
    entityTypes: [{ id: "case", name: "Case", attributes: { w: { type: "number", default: 0 } } }],
    objects: [
      ...(["a", "b"] as const).map((s, i) => ({
        kind: "source" as const,
        id: `src_${s}`,
        name: `Source ${s}`,
        entityType: "case",
        interarrival: exponential(4 + i),
        assign: [{ attribute: "w", value: { kind: "expression" as const, expr: "uniform(1, 3)" } }],
      })),
      {
        kind: "conveyor",
        id: "feed_a",
        name: "Feed A",
        length: "drawn",
        speed: { value: 0.5, unit: "m/s" },
      },
      {
        kind: "conveyor",
        id: "feed_b",
        name: "Feed B",
        length: { value: 6, unit: "m" },
        speed: { value: 0.4, unit: "m/s" },
        belt: {
          kind: "nonAccumulating",
          stations: [
            {
              position: { value: 3, unit: "m" },
              time: { kind: "expression", expr: "uniform(1, 2) * 1 s", unit: "s" },
            },
          ],
        },
      },
      {
        kind: "conveyor",
        id: "main",
        name: "Main",
        length: { value: 12, unit: "m" },
        speed: { value: 0.6, unit: "m/s" },
        gap: { value: 0.3, unit: "m" },
      },
      {
        kind: "transfer",
        id: "turn",
        name: "Turntable",
        device: "turntable",
        passTime: { value: 1.2, unit: "s" },
        turnTime: { value: 2.5, unit: "s" },
        straight: [{ from: "main", to: "heavy" }],
        divert: { kind: "condition", cases: [{ when: "w > 2", to: "heavy" }], default: "light" },
      },
      { kind: "sink", id: "heavy", name: "Heavy" },
      { kind: "sink", id: "light", name: "Light" },
    ],
    connections: [
      { id: "c1", from: "src_a", to: "feed_a" },
      { id: "c2", from: "src_b", to: "feed_b" },
      { id: "c3", from: "feed_a", to: "main" },
      { id: "c4", from: "feed_b", to: "main" },
      { id: "c5", from: "main", to: "turn" },
      { id: "c6", from: "turn", to: "heavy" },
      { id: "c7", from: "turn", to: "light" },
    ],
  },
  runSettings: { horizon: { value: 8, unit: "h" } },
};

it("a conveyor network reproduces its golden", () => {
  const layout = Layout.parse({
    schemaVersion: 2,
    units: "m",
    belts: [
      {
        id: "feed_a",
        start: { x: 0, y: 0 },
        pieces: [
          { kind: "straight", length: 3 },
          { kind: "curve", radius: 1.5, angle: 90 },
          { kind: "straight", length: 2 },
        ],
      },
    ],
  });
  expect(goldenHash(Project.parse(CONVEYORS), layout)).toBe(
    "66d4f75582f593211535170af524cba5a10e811c341034fd5761b5fa1c959e9f",
  );
});

// Wave 8: random arrivals of three classes put away by ABC share and at random, an exponential
// dwell, a lift to a mezzanine and two cranes sharing one runway, all on seeded streams.
const STORAGE: ProjectInput = {
  schemaVersion: 1,
  name: "storage and lifting",
  model: {
    entityTypes: [
      { id: "load", name: "Load", attributes: { cls: { type: "string", default: "C" } } },
    ],
    objects: [
      {
        kind: "source",
        id: "in",
        name: "In",
        entityType: "load",
        interarrival: exponential(40),
        assign: [
          {
            attribute: "cls",
            value: {
              kind: "choice",
              options: [
                { value: "A", weight: 0.2 },
                { value: "B", weight: 0.3 },
                { value: "C", weight: 0.5 },
              ],
            },
          },
        ],
      },
      {
        kind: "rack",
        id: "abc",
        name: "ABC rack",
        structure: {
          kind: "rack",
          aisles: 2,
          bays: 6,
          levels: 3,
          deep: "double",
          bayWidth: { value: 1.5, unit: "m" },
          levelHeight: { value: 1.2, unit: "m" },
          aisleWidth: { value: 3, unit: "m" },
          faceDepth: { value: 1.2, unit: "m" },
        },
        handling: {
          units: 2,
          horizontal: { value: 2, unit: "m/s" },
          vertical: { value: 0.4, unit: "m/s" },
          handleTime: { value: 6, unit: "s" },
        },
        putAway: {
          kind: "class",
          attribute: "cls",
          classes: [
            { value: "A", share: 0.2 },
            { value: "B", share: 0.3 },
            { value: "C", share: 0.5 },
          ],
        },
        dwell: exponential(1200),
      },
      {
        kind: "rack",
        id: "lanes",
        name: "Floor lanes",
        structure: {
          kind: "floor",
          aisles: 1,
          lanes: 4,
          laneDepth: 3,
          stack: 2,
          laneWidth: { value: 1.4, unit: "m" },
          aisleWidth: { value: 3.5, unit: "m" },
          loadDepth: { value: 1.2, unit: "m" },
        },
        handling: {
          horizontal: { value: 1.5, unit: "m/s" },
          vertical: { value: 0.3, unit: "m/s" },
          motion: "sequential",
        },
        putAway: { kind: "random" },
        pick: { kind: "lifo" },
        dwell: exponential(300),
      },
      {
        kind: "lift",
        id: "lift",
        name: "Lift",
        cabin: 2,
        speed: { value: 0.5, unit: "m/s" },
        doorTime: { value: 3, unit: "s" },
      },
      {
        kind: "crane",
        id: "cranes",
        name: "Cranes",
        cranes: 2,
        bridge: { value: 1, unit: "m/s" },
        trolley: { value: 0.5, unit: "m/s" },
        hoist: { value: 0.25, unit: "m/s" },
        lift: { value: 1.5, unit: "m" },
        clearance: { value: 3, unit: "m" },
      },
      { kind: "sink", id: "out", name: "Out" },
    ],
    connections: [
      { id: "c1", from: "in", to: "abc" },
      { id: "c2", from: "abc", to: "lanes" },
      { id: "c3", from: "lanes", to: "lift" },
      { id: "c4", from: "lift", to: "cranes" },
      { id: "c5", from: "cranes", to: "out" },
    ],
  },
  runSettings: { horizon: { value: 8, unit: "h" } },
};

it("storage and lifting reproduce their golden", () => {
  const box = { width: 2, depth: 2, height: 1 };
  const layout = Layout.parse({
    schemaVersion: 2,
    units: "m",
    levels: [{ id: "mezz", name: "Mezzanine", elevation: 4 }],
    objects: {
      lanes: { x: 10, y: 10, size: { width: 6, depth: 10, height: 3 } },
      lift: { x: 20, y: 10, size: box },
      cranes: { x: 30, y: 10, level: "mezz", size: { width: 30, depth: 10, height: 6 } },
      out: { x: 42, y: 12, level: "mezz", size: box },
    },
  });
  const planned = planRun(Project.parse(STORAGE), { layout });
  if (!planned.ok) throw new Error(JSON.stringify(planned.issues));
  const [rep] = executeRun(planned.plan).outcomes;
  if (rep?.status !== "completed") throw new Error(JSON.stringify(rep));
  // About 720 arrivals in 8 h; every crane job spans the runway from the lift (u = 5 m) to the
  // drop (u = 27 m), so the two cranes always wait for each other: about 70 s a load, 400 in 8 h.
  expect(rep.result.system.completions).toBeGreaterThan(380);
  expect(rep.result.system.completions).toBeLessThan(430);
  expect(rep.result.conservation.balanced).toBe(true);
  expect(goldenHash(Project.parse(STORAGE), layout)).toBe(
    "cb65e5b0d58a2aae8cbb4ff19a338d157b0d781d9359cfaa1b6dc59ec30d2ba4",
  );
});

// Wave 4: datasets and user statistics on the expression-draws line, seed 42. Observers read
// state after events and divide by time, so a runtime that orders or rounds differently changes
// this hash; without them the run is the one pinned above (packages/fixtures/test/observers.test.ts).
it("observers on the expression-draws line reproduce their golden", () => {
  const base = Project.parse(STOCHASTIC_EXPRESSIONS);
  const project = Project.parse({
    ...base,
    model: {
      ...base.model,
      datasets: [
        { id: "queue", name: "Queue", expr: 'contents("q")', maxPoints: 200 },
        {
          id: "busy",
          name: "Station busy",
          expr: 'state("p") = "busy"',
          sample: { kind: "interval", every: { value: 5, unit: "min" } },
        },
      ],
      statistics: [
        { kind: "level", id: "wip", name: "WIP", value: 'wip() + 0.5 * contents("q")' },
        { kind: "tally", id: "heavy_w", name: "Heavy weight", at: "heavy", value: "w" },
      ],
    },
  });
  expect(goldenHash(project)).toBe(
    "e42f1bc233e4492ed4f2308f980df2ee96dfefd223f4d35ba8b41cd608d95983",
  );
});

// Wave 14: a fluid network with random truck loads and arrivals, a valve opened by a random
// expression, thresholds switching a valve, a blender, a line of product, a filler and a
// discharger. Fluid time is a double, so this pins the order of every + − × ÷ in the network.
it("a fluid network reproduces its golden", () => {
  expect(goldenHash(Project.parse(FLUID_NETWORK))).toBe(
    "f11496544d2a70ad5d7aab1797dfe3818b7a5e39131cfaac53261cacfa418452",
  );
});

// Wave 13: a rail shuttle with random arrivals. Two trains pass each other on a loop between two
// switches, load where the line ends and unload at the far end, round and round, for 8 h.
const RAIL: ProjectInput = {
  schemaVersion: 1,
  name: "rail shuttle",
  model: {
    entityTypes: [{ id: "part", name: "Part" }],
    objects: [
      {
        kind: "railYard",
        id: "yard",
        name: "Yard",
        nodes: [
          { id: "dock", x: 0, y: 0 },
          { id: "w", x: 200, y: 0 },
          { id: "e", x: 800, y: 0 },
          { id: "far", x: 1000, y: 0 },
        ],
        tracks: [
          { id: "load", from: "dock", to: "w" },
          { id: "north", from: "w", to: "e" },
          { id: "south", from: "w", to: "e", length: { value: 640, unit: "m" } },
          { id: "unload", from: "e", to: "far" },
        ],
        switches: [
          { node: "w", toe: "load", normal: "north", reverse: "south" },
          { node: "e", toe: "unload", normal: "north", reverse: "south" },
        ],
      },
      ...["t1", "t2"].map((id, i): NonNullable<ProjectInput["model"]["objects"]>[number] => ({
        kind: "train",
        id,
        name: id,
        yard: "yard",
        locomotive: {
          speed: { value: 12, unit: "m/s" },
          acceleration: { value: 0.4, unit: "m/s2" },
          deceleration: { value: 0.8, unit: "m/s2" },
        },
        cars: [{ count: 4, capacity: 5 }],
        start: { track: i === 0 ? "north" : "south", facing: "w" },
        itinerary: [
          { kind: "load", transport: "carry", until: "available" },
          { kind: "move", track: i === 0 ? "north" : "south" },
          { kind: "unload", transport: "carry" },
          { kind: "move", track: i === 0 ? "north" : "south" },
        ],
        repeat: true,
      })),
      {
        kind: "source",
        id: "src",
        name: "Source",
        entityType: "part",
        interarrival: exponential(20),
      },
      {
        kind: "railTransport",
        id: "carry",
        name: "Carry",
        yard: "yard",
        loadTrack: "load",
        unloadTrack: "unload",
        loadTime: exponential(4),
        unloadTime: exponential(3),
      },
      { kind: "sink", id: "out", name: "Out" },
    ],
    connections: [
      { id: "c1", from: "src", to: "carry" },
      { id: "c2", from: "carry", to: "out" },
    ],
  },
  runSettings: { horizon: { value: 8, unit: "h" } },
};

it("a rail shuttle reproduces its golden", () => {
  expect(goldenHash(Project.parse(RAIL))).toBe(
    "e8633385e701cd8d3a47d1c65534e04b5d816f920e7fe2cd8d45b002598f908b",
  );
});
