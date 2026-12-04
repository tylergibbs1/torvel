import { createHash } from "node:crypto";
import { Layout, Project, type ProjectInput } from "@torvel/contracts";
import { executeRun, planRun } from "@torvel/model";
import { describe, expect, it } from "vitest";
import { exponential } from "../src/dsl.ts";
import { loadSample, REFERENCE_FIXTURES, type SampleName } from "../src/index.ts";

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
