/**
 * The floor grows under whatever is drawn past its edge, as the edit lands, not only when the
 * project is opened again: every document change goes through the model store's commit.
 */
import { type Belt, ObjectId, type SpaceMarkup } from "@torvel/contracts";
import { describe, expect, it } from "vitest";
import { sampleDocument, sampleProject } from "../src/data/mock/sample-line.ts";
import { undo } from "../src/state/history.ts";
import { createModelStore } from "../src/state/model-store.ts";
import { floorResizeShift, floorToWorld, worldToFloor } from "../src/workspace/three/framing.ts";

const store = () => createModelStore({ project: sampleProject, document: sampleDocument() });

const belt = (x: number, y: number): Belt => ({
  id: ObjectId.parse("far_belt"),
  start: { x, y },
  heading: 0,
  width: 0.6,
  pieces: [{ kind: "straight", length: 10 }],
});

describe("floor growth", () => {
  it("grows the floor under a belt drawn past its far corner", () => {
    const s = store();
    const before = s.getState().history.present.layout;
    const space: SpaceMarkup = {
      ...s.getState().history.present.space,
      belts: [belt(before.width + 5, before.depth + 5)],
    };
    s.getState().setSpace(space, "Draw belt");
    const after = s.getState().history.present.layout;
    // The belt runs 10 m along x from 5 m past the corner; the floor keeps a margin beyond it.
    expect(after.width).toBeGreaterThanOrEqual(before.width + 15);
    expect(after.depth).toBeGreaterThan(before.depth + 5);
  });

  it("never shrinks the floor, and leaves an edit that fits unchanged", () => {
    const s = store();
    const before = s.getState().history.present.layout;
    const space: SpaceMarkup = { ...s.getState().history.present.space, belts: [belt(1, 1)] };
    s.getState().setSpace(space, "Draw belt");
    const after = s.getState().history.present.layout;
    expect([after.width, after.depth]).toEqual([before.width, before.depth]);
  });

  it("undo takes the grown floor back with the drawing", () => {
    const s = store();
    const before = s.getState().history.present.layout;
    const space: SpaceMarkup = {
      ...s.getState().history.present.space,
      belts: [belt(before.width + 5, 1)],
    };
    s.getState().setSpace(space, "Draw belt");
    const undone = undo(s.getState().history).present.layout;
    expect(undone.width).toBe(before.width);
  });

  it("grows the floor under rail track, so a yard needs no sizing of its own", () => {
    const s = store();
    const id = s.getState().addBlock("railYard", { x: 2, y: 2 });
    s.getState().update(id, "railYard", "Draw track", (y) => ({
      ...y,
      nodes: [...y.nodes, { id: "far", x: 300, y: 90 }],
      tracks: [...y.tracks, { id: "spur", from: "n3", to: "far" }],
    }));
    const after = s.getState().history.present.layout;
    expect(after.width).toBeGreaterThanOrEqual(304);
    expect(after.depth).toBeGreaterThanOrEqual(94);
  });
});

describe("a growing floor stays still on screen", () => {
  it("moves the 3D camera with the world origin, keeping the floor point under the view centre", () => {
    const prev = { width: 50, depth: 25 };
    const next = { width: 82, depth: 40 };
    const centre = { x: 31.5, y: 12 };
    const [x, , z] = floorToWorld(prev, centre);
    const d = floorResizeShift(prev, next);
    expect(worldToFloor(next, x + d.x, z + d.z)).toEqual(centre);
  });
});
