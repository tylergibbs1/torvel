import { applyEdits, EditOpSchema } from "@torvel/commands";
import { Layout, ObjectId, Project } from "@torvel/contracts";
import { loadSample, SAMPLE_NAMES } from "@torvel/fixtures";
import { describe, expect, it } from "vitest";
import type { ServerFiles } from "../src/data/server/mapping/shared.ts";
import { filesToDocument } from "../src/data/server/mapping/to-document.ts";
import { documentToFiles } from "../src/data/server/mapping/to-project.ts";
import type { ModelDocument } from "../src/data/types.ts";
import { pickBoxes } from "../src/workspace/three/pick.ts";

const empty: ServerFiles = {
  project: Project.parse({
    schemaVersion: 1,
    name: "Belt",
    model: {},
    runSettings: { horizon: { value: 1, unit: "h" } },
  }),
  layout: Layout.parse({ schemaVersion: 2, units: "m" }),
};

/** A conveyor that is both placed on the floor and drawn as a belt, as an agent can make one. */
const placedAndDrawn: ServerFiles = applyEdits(
  empty,
  [
    {
      op: "set_markup",
      item: {
        kind: "belt",
        belt: { id: "belt", start: { x: 2, y: 2 }, pieces: [{ kind: "straight", length: 6 }] },
      },
    },
    { op: "add_entity_type", entityType: { id: "part", name: "Part" } },
    {
      op: "add_object",
      object: {
        id: "src",
        kind: "source",
        name: "Src",
        entityType: "part",
        interarrival: { kind: "constant", value: 5, unit: "s" },
      },
      placement: { x: 1, y: 2, size: { width: 1, depth: 1, height: 1 } },
    },
    {
      op: "add_object",
      object: {
        id: "belt",
        kind: "conveyor",
        name: "Belt",
        length: "drawn",
        speed: { value: 1, unit: "m/s" },
      },
      placement: { x: 5, y: 2, size: { width: 6, depth: 1, height: 0.8 } },
    },
    { op: "add_object", object: { id: "out", kind: "sink", name: "Out" } },
    { op: "connect", from: "src", to: "belt" },
    { op: "connect", from: "belt", to: "out" },
  ].map((op) => EditOpSchema.parse(op)),
);

/** Objects that more than one renderer would draw: as a machine on a footprint, and by markup. */
function drawnTwice(doc: ModelDocument): string[] {
  const machines = new Set(pickBoxes(doc).map((b) => b.id as string));
  const footprints = new Set(Object.keys(doc.layout.footprints));
  return doc.space.belts
    .map((b) => b.id as string)
    .filter((id) => machines.has(id) || footprints.has(id));
}

describe("one object, one drawing", () => {
  it("a conveyor drawn as a belt is drawn by the belt only, in Layout and in 3D", () => {
    const doc = filesToDocument(placedAndDrawn);
    expect(doc.blocks.belt?.kind).toBe("conveyor");
    expect(drawnTwice(doc)).toEqual([]);
    expect(pickBoxes(doc).map((b) => b.id)).toEqual(["src"]);
  });

  it("saving keeps the placement the editor does not show", () => {
    const doc = filesToDocument(placedAndDrawn);
    const saved = documentToFiles(doc, placedAndDrawn);
    if (!saved.ok) throw new Error(JSON.stringify(saved.problems));
    const belt = ObjectId.parse("belt");
    expect(saved.files.layout.objects[belt]).toEqual(placedAndDrawn.layout.objects[belt]);
  });

  it.each(SAMPLE_NAMES)("sample %s draws every object once", (name) => {
    const { project, layout } = loadSample(name);
    expect(drawnTwice(filesToDocument({ project, layout }))).toEqual([]);
  });
});
