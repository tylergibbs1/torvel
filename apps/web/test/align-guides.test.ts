import { describe, expect, it } from "vitest";
import { alignGuides, type Box, boundsOf, NO_LOCK } from "../src/workspace/canvas/align-guides.ts";
import { alignFlowMove } from "../src/workspace/process/flow-align.ts";
import { NODE_H } from "../src/workspace/process/geometry.ts";

const box = (x: number, y: number, w = 10, h = 10): Box => ({ x, y, w, h });

describe("alignment guides", () => {
  it("snaps a near-aligned centre line and draws a guide through both boxes", () => {
    const r = alignGuides(box(101, 50), [box(100, 0)], 8);
    expect(r.offset).toEqual({ x: -1, y: 0 });
    const v = r.guides.filter((g) => g.axis === "x");
    // One calm guide per axis: the centre line, to the nearest matched box.
    expect(v.map((g) => g.at)).toEqual([105]);
    // The guide spans from the other box's top to the moved box's bottom.
    expect(v[0]).toMatchObject({ from: 0, to: 60 });
    // Each matched point once, even where both boxes share it.
    for (const g of r.guides)
      expect(new Set(g.points.map((p) => `${p.x}:${p.y}`)).size).toBe(g.points.length);
  });

  it("snaps both axes at once, to the nearest line on each", () => {
    const r = alignGuides(box(96, 203), [box(100, 0), box(300, 200)], 8);
    expect(r.offset).toEqual({ x: -1, y: 2 });
    expect(new Set(r.guides.map((g) => g.axis))).toEqual(new Set(["x", "y"]));
  });

  it("matches edges against other edges, not just centres", () => {
    // Moving box's left edge (121) is 1 from the other's right edge (120).
    const r = alignGuides(box(121, 50), [box(100, 0, 20, 10)], 8);
    expect(r.offset.x).toBe(-1);
  });

  it("does nothing beyond the threshold", () => {
    const r = alignGuides(box(130, 50), [box(100, 0)], 8);
    expect(r).toMatchObject({ offset: { x: 0, y: 0 }, guides: [], lock: NO_LOCK });
  });

  it("does nothing with no other boxes", () => {
    expect(alignGuides(box(0, 0), [], 8).guides).toEqual([]);
  });

  it("holds a snap until the pointer is well past it (acquire at 8, release at 12)", () => {
    const other = [box(100, 0, 2, 10)];
    // Snapped at half a unit off; then the pointer drifts 10.5 off: past acquire, inside release.
    const first = alignGuides(box(100.5, 50, 2, 2), other, 8);
    expect(first.offset.x).toBe(-0.5);
    const held = alignGuides(box(110.5, 50, 2, 2), other, 8, first.lock);
    expect(held.offset.x).toBe(-10.5);
    expect(held.guides.some((g) => g.axis === "x")).toBe(true);
    // Without the held lock, that position does not snap.
    expect(alignGuides(box(110.5, 50, 2, 2), other, 8).offset.x).toBe(0);
    // 12.5 off is past the release distance: the lock lets go.
    const released = alignGuides(box(112.5, 50, 2, 2), other, 8, held.lock);
    expect(released.offset.x).toBe(0);
    expect(released.lock.x).toBeNull();
  });

  it("bounds several boxes as one", () => {
    expect(boundsOf([box(0, 0), box(20, 5, 5, 30)])).toEqual({ x: 0, y: 0, w: 25, h: 35 });
    expect(boundsOf([])).toBeNull();
  });
});

describe("flowchart alignment", () => {
  it("moves the whole dragged group by one offset onto another card's row", () => {
    const diagram = { a: { x: 0, y: 120 }, b: { x: 300, y: 300 }, c: { x: 600, y: 300 } };
    const r = alignFlowMove(diagram, { b: { x: 300, y: 126 }, c: { x: 600, y: 126 } }, 8);
    expect(r.moves).toEqual({ b: { x: 300, y: 120 }, c: { x: 600, y: 120 } });
    expect(r.guides.some((g) => g.axis === "y" && g.at === 120 + NODE_H / 2)).toBe(true);
  });
});
