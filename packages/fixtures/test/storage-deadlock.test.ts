import {
  Layout,
  type LayoutInput,
  ObjectId,
  Project,
  type ProjectInput,
  TorvelError,
} from "@torvel/contracts";
import { createSimulation } from "@torvel/engine";
import { compile } from "@torvel/model";
import { describe, expect, it } from "vitest";
import { chain, constant, finite, PART, project, seconds } from "../src/dsl.ts";

// The storage family in the wait-for graph (docs/simulation-semantics.md, "Deadlock"). Only a
// rack refuses loads: cranes, lifts and pick tours take every load, so a loop closed through one
// of them always has room; a loop through a rack and a queue locks, and a crane holding a load
// for that rack waits with it.

type Objects = NonNullable<ProjectInput["model"]>["objects"];
type Connections = NonNullable<ProjectInput["model"]>["connections"];

const m = (value: number) => ({ value, unit: "m" }) as const;
const mps = (value: number) => ({ value, unit: "m/s" }) as const;
const BOX = { width: 2, depth: 2, height: 1 };

/** One bay on one level: two slots, a second's trip each way, no dwell. */
const RACK = {
  kind: "rack",
  id: "rack",
  name: "rack",
  structure: {
    kind: "rack",
    aisles: 1,
    bays: 1,
    levels: 1,
    bayWidth: m(2),
    levelHeight: m(2),
    aisleWidth: m(3),
    faceDepth: m(1),
  },
  handling: { horizontal: mps(1), vertical: mps(1) },
};
const CRANE = {
  kind: "crane",
  id: "crane",
  name: "crane",
  bridge: mps(1),
  trolley: mps(1),
  hoist: mps(1),
  lift: m(1),
};
const LIFT = { kind: "lift", id: "lift", name: "lift", cabin: 1, speed: mps(1) };
const QUEUE = { kind: "queue", id: "q", name: "q", capacity: finite(1) };

const loop = (objects: object[], connections: object[]) =>
  project(
    "storage loop",
    {
      entityTypes: PART,
      objects: [
        { kind: "source", id: "src", name: "src", entityType: "part", interarrival: constant(1) },
        ...objects,
      ] as Objects,
      connections: connections as Connections,
    },
    { horizon: seconds(600) },
  );

const LAYOUT: LayoutInput = {
  schemaVersion: 2,
  units: "m",
  levels: [{ id: "up", name: "Up", elevation: 3 }],
  objects: {
    src: { x: 2, y: 2, size: BOX },
    q: { x: 6, y: 2, size: BOX },
    crane: { x: 10, y: 5, size: { width: 20, depth: 10, height: 6 } },
    lift: { x: 14, y: 2, size: BOX },
    rack: { x: 18, y: 8, level: "up", size: BOX },
  },
} as LayoutInput;

function run(input: ProjectInput) {
  const compiled = compile(Project.parse(input), { layout: Layout.parse(LAYOUT) });
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.issues));
  const sim = createSimulation(compiled.engineModel, { seed: 1, horizon: 600_000, warmup: 0 });
  let thrown: unknown;
  try {
    sim.runToHorizon();
  } catch (e) {
    thrown = e;
  }
  return { thrown, sim };
}

describe("storage in the wait-for graph", () => {
  it("stops a rack and a queue that wait for each other, with a crane feeding them", () => {
    const { thrown, sim } = run(
      loop([CRANE, RACK, QUEUE], [...chain("src", "crane", "rack", "q", "rack")]),
    );
    expect(thrown).toBeInstanceOf(TorvelError);
    const error = thrown as TorvelError;
    expect(error.code).toBe("deadlock");
    expect(error.message).toContain('"rack" waits for "q"');
    expect(error.message).toContain('"q" waits for "rack"');
    // Two loads in the rack (one waiting at its I/O point) and one in the queue.
    expect(sim.snapshot().objects[ObjectId.parse("rack")]?.occupancy).toBe(2);
  });

  it.each([
    ["a crane", CRANE, "crane"],
    ["a lift", LIFT, "lift"],
  ])("runs on while %s carries the queue's loads back to the full rack", (_name, carrier, id) => {
    // The queue hands every load to the carrier at once, so the rack's retrieved load always
    // finds room; the carrier's job ends at the full rack and waits for room as loads leave.
    const { thrown, sim } = run(
      loop([carrier, RACK, QUEUE], [...chain("src", "rack", "q", id, "rack")]),
    );
    expect((thrown as Error | undefined)?.message).toBeUndefined();
    expect(sim.now).toBe(600_000);
    expect(sim.results().objects[ObjectId.parse("q")]?.exited ?? 0).toBeGreaterThan(50);
  });
});
