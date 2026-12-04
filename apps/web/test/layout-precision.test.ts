import { describe, expect, it } from "vitest";
import type { FloorLayout, Footprint } from "../src/data/types.ts";
import { clearances, footprintClearances } from "../src/workspace/canvas/clearances.ts";
import { nudgedPositions, rotatedFootprints } from "../src/workspace/canvas/layout-edits.ts";

const fp = (x: number, y: number, w = 2, d = 2, rotation = 0): Footprint => ({
  x,
  y,
  w,
  d,
  rotation,
});

const floor = (footprints: Record<string, Footprint>): FloorLayout => ({
  width: 20,
  depth: 10,
  footprints,
  paths: [],
  areas: [],
});

describe("clearance dimensions", () => {
  it("measures the gap to the nearest facing neighbour on each side, else to the floor edge", () => {
    // Box 4..6 × 4..6; a neighbour 9..11 to the right overlapping in y; one far above, off to the side.
    const box = { x: 4, y: 4, w: 2, h: 2 };
    const right = { id: "r", box: { x: 9, y: 3, w: 2, h: 2 } };
    const farRight = { id: "rr", box: { x: 14, y: 4, w: 2, h: 2 } };
    const offAxis = { id: "o", box: { x: 12, y: 0, w: 2, h: 1 } };
    const out = clearances(box, [farRight, right, offAxis], { width: 20, depth: 10 });
    const by = Object.fromEntries(out.map((c) => [c.side, c]));
    expect(by.right).toMatchObject({ gap: 3, to: "r" });
    // Drawn across the overlap of the two spans (y 4..5), at its middle.
    expect(by.right?.from).toEqual({ x: 6, y: 4.5 });
    expect(by.right?.end).toEqual({ x: 9, y: 4.5 });
    expect(by.left).toMatchObject({ gap: 4, to: null });
    expect(by.up).toMatchObject({ gap: 4, to: null });
    expect(by.down).toMatchObject({ gap: 4, to: null });
  });

  it("leaves out sides with no room: touching or overlapping neighbours, flush floor edges", () => {
    const out = clearances(
      { x: 0, y: 2, w: 2, h: 2 },
      [{ id: "t", box: { x: 2, y: 2, w: 1, h: 1 } }],
      { width: 20, depth: 10 },
    );
    expect(out.map((c) => c.side).sort()).toEqual(["down", "up"]);
  });

  it("measures a moving group as one box against everything not moving, using live positions", () => {
    const layout = floor({ a: fp(5, 5), b: fp(8, 5), c: fp(15, 5) });
    const out = footprintClearances(layout, ["a", "b"]);
    const right = out.find((c) => c.side === "right");
    // Group spans 4..9; c starts at 14.
    expect(right).toMatchObject({ gap: 5, to: "c" });
    expect(out.find((c) => c.side === "left")).toMatchObject({ gap: 4, to: null });
  });
});

describe("nudging with the arrow keys", () => {
  it("moves the selection one step and keeps the rest still", () => {
    const layout = floor({ a: fp(5, 5), b: fp(10, 5) });
    expect(nudgedPositions(layout, ["a"], "down", 0.5)).toEqual({ a: { x: 5, y: 5.5 } });
    expect(nudgedPositions(layout, ["a"], "left", 1)).toEqual({ a: { x: 4, y: 5 } });
  });

  it("stops flush against a facing neighbour instead of running into it", () => {
    // a's right edge at 6, b's left edge at 6.3: a 0.5 step stops 0.3 later, touching.
    const layout = floor({ a: fp(5, 5), b: fp(7.3, 5) });
    expect(nudgedPositions(layout, ["a"], "right", 0.5).a?.x).toBeCloseTo(5.3);
    // Already touching: the next press goes on by a full step (the user asked for it).
    const touching = floor({ a: fp(5, 5), b: fp(7, 5) });
    expect(nudgedPositions(touching, ["a"], "right", 0.5).a?.x).toBeCloseTo(5.5);
  });

  it("keeps every footprint on the floor", () => {
    const layout = floor({ a: fp(1.2, 5) });
    expect(nudgedPositions(layout, ["a"], "left", 1).a?.x).toBe(1);
  });
});

describe("rotating by a quarter turn", () => {
  it("turns one footprint in place", () => {
    const layout = floor({ a: fp(5, 5, 4, 2) });
    expect(rotatedFootprints(layout, ["a"], 1)).toEqual({ a: fp(5, 5, 4, 2, 90) });
    expect(rotatedFootprints(layout, ["a"], -1).a?.rotation).toBe(270);
  });

  it("turns a selection rigidly about the centre of its bounds, clockwise on screen", () => {
    // Bounds 4..10 × 4..6, centre (7, 5). a sits left of centre, so a clockwise turn puts it above.
    const layout = floor({ a: fp(5, 5), b: fp(9, 5) });
    const out = rotatedFootprints(layout, ["a", "b"], 1);
    expect(out.a).toMatchObject({ x: 7, y: 3, rotation: 90 });
    expect(out.b).toMatchObject({ x: 7, y: 7, rotation: 90 });
  });

  it("keeps the turned footprints on the floor", () => {
    // 6 m long along x near the top edge: turned, it would poke 2 m past y = 0.
    const layout = floor({ a: fp(5, 1, 6, 2) });
    const a = rotatedFootprints(layout, ["a"], 1).a;
    expect(a?.y).toBe(3);
  });
});
