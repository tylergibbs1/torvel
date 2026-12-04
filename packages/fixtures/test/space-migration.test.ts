import { Layout, Project, type ScenarioRef } from "@torvel/contracts";
import { compile } from "@torvel/model";
import { describe, expect, it } from "vitest";
import {
  chain,
  constant,
  loadSample,
  PART,
  project,
  REFERENCE_FIXTURES,
  SAMPLE_NAMES,
  seconds,
} from "../src/index.ts";

const BOX = { width: 2, depth: 2, height: 1 };

/**
 * An old floor with several walking sites and paths that cross, share corners, run through
 * a station's box mid-way and leave one station unreached (it walks the straight line).
 */
export const LADDER = {
  project: project(
    "ladder",
    {
      entityTypes: PART,
      objects: [
        { kind: "source", id: "src", name: "In", entityType: "part", interarrival: constant(300) },
        {
          kind: "transportLink",
          id: "belt",
          name: "Belt",
          travel: { kind: "path", path: "rail", speed: { value: 2, unit: "m/s" } },
          capacity: { kind: "unbounded" },
        },
        {
          kind: "resourcePool",
          id: "op",
          name: "Op",
          capacity: 2,
          movement: { home: "op", speed: { value: 1.3, unit: "m/s" }, return: "home" },
        },
        ...["a", "b", "c", "d"].map((id) => ({
          kind: "processor" as const,
          id,
          name: id.toUpperCase(),
          processTime: constant(40),
          resources: [{ pool: "op", quantity: 1 }],
        })),
        { kind: "sink", id: "out", name: "Out" },
      ],
      connections: chain("src", "belt", "a", "b", "c", "d", "out"),
    },
    { horizon: seconds(3600) },
  ),
  layout: {
    schemaVersion: 1,
    units: "m",
    objects: {
      op: { x: 0, y: 0, size: BOX },
      src: { x: -5, y: 0, size: BOX },
      a: { x: 10, y: 10, size: BOX },
      b: { x: 20.0004, y: 0.3, size: BOX },
      c: { x: 5, y: 20, rotation: 90, size: { width: 4, depth: 2, height: 1 } },
      d: { x: 40, y: 40, size: BOX },
    },
    paths: [
      {
        id: "rail",
        transportLink: "belt",
        points: [
          { x: -5, y: 0 },
          { x: 0.5, y: 0.5 },
          { x: 10.3, y: 0.7 },
          { x: 10.3, y: 9.6 },
        ],
      },
      {
        id: "aisle",
        transportLink: "belt",
        points: [
          { x: 10.3005, y: 0.7004 },
          { x: 20, y: 0.6 },
          { x: 20, y: 20 },
          { x: 5.7, y: 20.1 },
          { x: 0.2, y: 0.1 },
        ],
      },
    ],
  },
};

/**
 * Model hashes of every sample scenario and every reference fixture drawn on a floor, as they
 * were before layout paths became networks. The hash covers resolved path lengths and walking
 * distances, so an unchanged snapshot proves that old projects migrate with identical results.
 * This snapshot must never change.
 */
function hashOf(project: unknown, layout: unknown, scenario?: ScenarioRef): string {
  const compiled = compile(Project.parse(project), {
    layout: Layout.parse(layout),
    ...(scenario === undefined ? {} : { scenario }),
  });
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.issues));
  return compiled.modelHash;
}

describe("old floor layouts", () => {
  it("keep their model hashes", async () => {
    const hashes: Record<string, string> = {};
    for (const name of SAMPLE_NAMES) {
      const { project, layout } = loadSample(name);
      hashes[name] = hashOf(project, layout);
      for (const s of project.scenarios) hashes[`${name}/${s.id}`] = hashOf(project, layout, s.id);
    }
    for (const f of REFERENCE_FIXTURES) {
      if (f.kind !== "deterministic" || f.layout?.schemaVersion !== 1) continue;
      hashes[f.id] = hashOf(f.project, f.layout);
    }
    hashes.ladder = hashOf(LADDER.project, LADDER.layout);
    await expect(`${JSON.stringify(hashes, null, 2)}\n`).toMatchFileSnapshot(
      "./golden/space-migration-hashes.json",
    );
  });
});
