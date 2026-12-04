/**
 * Editing conveyors in the GUI: drawing belts (corners turned on curves, spurs and merges by
 * snapping to belt ends), deleting them, and the stations, merge and divert Properties edit,
 * each saved the way the model reads it.
 */
import { applyEdits, EditOpSchema } from "@torvel/commands";
import { Layout, Project } from "@torvel/contracts";
import { describe, expect, it } from "vitest";
import { beltPolyline } from "../src/data/belt-geometry.ts";
import type { ServerFiles } from "../src/data/server/mapping/shared.ts";
import { filesToDocument } from "../src/data/server/mapping/to-document.ts";
import { documentToFiles } from "../src/data/server/mapping/to-project.ts";
import type { BlockOfKind, ModelDocument } from "../src/data/types.ts";
import { deleteObjects } from "../src/state/document-ops.ts";
import { beltThrough, drawBelt, snapToBeltEnd } from "../src/workspace/layout/space/belt-draw.ts";
import { finish, press } from "../src/workspace/layout/space/draw.ts";
import { hitBelt } from "../src/workspace/layout/space/hit.ts";
import { floorToWorld } from "../src/workspace/three/framing.ts";
import { buildPickIndex, pickBlock, pickBoxes } from "../src/workspace/three/pick.ts";

const empty: ServerFiles = {
  project: Project.parse({
    schemaVersion: 1,
    name: "Belts",
    model: {},
    runSettings: { horizon: { value: 1, unit: "h" } },
  }),
  layout: Layout.parse({ schemaVersion: 2, units: "m" }),
};

const drawn = (doc: ModelDocument, points: [number, number][]) => {
  const r = drawBelt(doc, null, points);
  if (!r.ok) throw new Error(r.problem);
  return r;
};
const conveyorOf = (doc: ModelDocument, id: string) => doc.blocks[id] as BlockOfKind<"conveyor">;
const saved = (doc: ModelDocument) => {
  const r = documentToFiles(doc, empty);
  if (!r.ok) throw new Error(JSON.stringify(r.problems));
  return r.files;
};

describe("drawing a belt", () => {
  it("is a polyline gesture: clicked corners, finished into the belt to make", () => {
    const d = { space: filesToDocument(empty).space, level: null, areaName: () => "" };
    let draft = press("belt", { kind: "none" }, [0, 0], d).draft;
    draft = press("belt", draft, [4, 0], d).draft;
    draft = press("belt", draft, [4, 3], d).draft;
    expect(finish("belt", draft, d).belt).toEqual([
      [0, 0],
      [4, 0],
      [4, 3],
    ]);
  });

  it("turns each corner on a curve and ends where the last click was", () => {
    const shape = beltThrough([
      [0, 0],
      [6, 0],
      [6, 4],
    ]);
    expect(shape?.pieces).toEqual([
      { kind: "straight", length: 5 },
      { kind: "curve", radius: 1, angle: 90 },
      { kind: "straight", length: 3 },
    ]);
    const line = shape ? beltPolyline(shape) : [];
    const end = line[line.length - 1];
    expect(end?.x).toBeCloseTo(6, 6);
    expect(end?.y).toBeCloseTo(4, 6);
  });

  it("turns a tight corner on a smaller curve so the straights beside it fit", () => {
    const shape = beltThrough([
      [0, 0],
      [2, 0],
      [2, -1],
    ]);
    // Half the shorter straight (0.5 m) is all a corner may take.
    expect(shape?.pieces).toEqual([
      { kind: "straight", length: 1.5 },
      { kind: "curve", radius: 0.5, angle: -90 },
      { kind: "straight", length: 0.5 },
    ]);
    expect(beltThrough([[0, 0]])).toBeNull();
  });

  it("is one conveyor, its length as drawn, with no footprint, saved as a belt", () => {
    const { doc, id } = drawn(filesToDocument(empty), [
      [2, 2],
      [10, 2],
    ]);
    expect(conveyorOf(doc, id).length).toBe("drawn");
    expect(doc.layout.footprints[id]).toBeUndefined();
    const files = saved(doc);
    expect(files.layout.belts).toEqual([
      expect.objectContaining({ id, start: { x: 2, y: 2 }, heading: 0 }),
    ]);
    expect(files.project.model.objects).toEqual([
      expect.objectContaining({ id, kind: "conveyor", length: "drawn" }),
    ]);
    // Placed nowhere else, so nothing draws it twice.
    expect(Object.keys(files.layout.objects)).not.toContain(id);
  });

  it("started on a belt's end takes its items; a second spur makes it divert round-robin", () => {
    const main = drawn(filesToDocument(empty), [
      [0, 0],
      [6, 0],
    ]);
    const end = snapToBeltEnd(main.doc.space, null, [6.1, 0.05], 0.3);
    expect(end).toEqual({ id: main.id, end: "end", at: [6, 0] });
    const a = drawn(main.doc, [
      [6, 0],
      [12, 0],
    ]);
    expect(a.doc.connections.map((c) => [c.from, c.to])).toEqual([[main.id, a.id]]);
    expect(conveyorOf(a.doc, main.id).divert).toBeNull();
    const b = drawn(a.doc, [
      [6, 0],
      [6, 6],
    ]);
    expect(conveyorOf(b.doc, main.id).divert).toEqual({ kind: "roundRobin", to: [a.id, b.id] });
    const model = saved(b.doc).project.model.objects.find((o) => o.id === (main.id as string));
    expect(model).toMatchObject({ divert: { kind: "roundRobin", to: [a.id, b.id] } });
  });

  it("finished on a belt's start feeds it: two belts merge into one", () => {
    const out = drawn(filesToDocument(empty), [
      [10, 0],
      [16, 0],
    ]);
    const a = drawn(out.doc, [
      [0, 0],
      [10, 0],
    ]);
    const b = drawn(a.doc, [
      [10, -6],
      [10, 0],
    ]);
    expect(b.doc.connections.map((c) => [c.from, c.to])).toEqual([
      [a.id, out.id],
      [b.id, out.id],
    ]);
    expect(conveyorOf(b.doc, out.id).merge).toEqual({ kind: "firstCome" });
  });
});

describe("selecting a belt", () => {
  const { doc, id } = drawn(filesToDocument(empty), [
    [2, 2],
    [8, 2],
    [8, 8],
  ]);

  it("on Layout, a press on its surface selects its conveyor; beside it, nothing", () => {
    expect(hitBelt(doc.space, null, [5, 2.2], 0.05)).toBe(id);
    expect(hitBelt(doc.space, null, [8.1, 6], 0.05)).toBe(id);
    expect(hitBelt(doc.space, null, [5, 3], 0.05)).toBeNull();
  });

  it("in 3D, a ray from above onto the belt picks its conveyor, round the curve too", () => {
    const index = buildPickIndex(pickBoxes(doc));
    const down = (x: number, y: number) => {
      const [wx, , wz] = floorToWorld(doc.layout, { x, y });
      return { origin: [wx, 20, wz] as const, dir: [0, -1, 0] as const };
    };
    expect(pickBlock(index, down(4, 2))).toBe(id);
    expect(pickBlock(index, down(7.7, 2.3))).toBe(id);
    expect(pickBlock(index, down(4, 4))).toBeNull();
  });
});

describe("deleting a belt-drawn conveyor", () => {
  it("removes its belt with it", () => {
    const { doc, id } = drawn(filesToDocument(empty), [
      [0, 0],
      [6, 0],
    ]);
    expect(deleteObjects(doc, [id]).space.belts).toEqual([]);
  });
});

describe("stations, merge and divert from Properties", () => {
  it("save as the model's belt stations, merge rule and divert rule", () => {
    const files = applyEdits(
      empty,
      [
        { op: "add_entity_type", entityType: { id: "part", name: "Part" } },
        {
          op: "add_object",
          object: {
            id: "belt",
            kind: "conveyor",
            name: "Belt",
            length: { value: 10, unit: "m" },
            speed: { value: 1, unit: "m/s" },
          },
        },
        { op: "add_object", object: { id: "a", kind: "sink", name: "A" } },
        { op: "add_object", object: { id: "b", kind: "sink", name: "B" } },
        { op: "connect", from: "belt", to: "a" },
        { op: "connect", from: "belt", to: "b" },
      ].map((op) => EditOpSchema.parse(op)),
    );
    const doc = filesToDocument(files);
    const belt = conveyorOf(doc, "belt");
    const edited: ModelDocument = {
      ...doc,
      blocks: {
        ...doc.blocks,
        belt: {
          ...belt,
          stations: [
            {
              name: "Label",
              position: 4,
              time: { kind: "constant", value: 3, unit: "s" },
              stop: "belt",
            },
          ],
          merge: { kind: "firstCome" },
          divert: {
            kind: "condition",
            cases: [{ when: "true", to: belt.id }],
            default: belt.id,
          },
        },
      },
    };
    const out = documentToFiles(edited, files);
    if (!out.ok) throw new Error(JSON.stringify(out.problems));
    const model = out.files.project.model.objects.find((o) => o.id === "belt");
    expect(model).toMatchObject({
      belt: {
        kind: "accumulating",
        stations: [
          {
            name: "Label",
            position: { value: 4, unit: "m" },
            time: { kind: "constant", value: 3, unit: "s" },
            stop: "belt",
          },
        ],
      },
      divert: { kind: "condition", cases: [{ when: "true", to: "belt" }], default: "belt" },
    });
    // Read back, the editor shows what it saved.
    expect(conveyorOf(filesToDocument(out.files), "belt").stations).toEqual(
      conveyorOf(edited, "belt").stations,
    );
  });
});
