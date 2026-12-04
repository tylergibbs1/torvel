import { describe, expect, it } from "vitest";
import { type Box, placePopover, placeScreenLabels } from "../src/workspace/canvas/label-policy.ts";

const view = { w: 800, h: 600 };
const overlap = (a: Box, b: Box) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

describe("label policy", () => {
  it("raises a colliding name on a longer stem instead of dropping it", () => {
    // Regression: "Quality decision" (a small router between Inspection and Scrap) collided
    // with its neighbours' names in 3D and was dropped, so the block had no name on screen.
    const placed = placeScreenLabels(
      [
        { id: "a", at: { x: 100, y: 100 }, w: 80, h: 16, forced: false },
        { id: "b", at: { x: 110, y: 102 }, w: 80, h: 16, forced: true },
        { id: "c", at: { x: 400, y: 100 }, w: 80, h: 16, forced: false },
      ],
      [],
      view,
    );
    expect([...placed.keys()].sort()).toEqual(["a", "b", "c"]);
    const a = placed.get("a") as Box;
    const b = placed.get("b") as Box;
    expect(overlap(a, b)).toBe(false);
    expect(a.y + a.h).toBeLessThan(100);
    expect(a.x).toBe(60);
  });

  it("drops a name only when every raised spot collides, the same one every frame", () => {
    const crowd = [0, 1, 2, 3, 4].map((k) => ({
      id: `f${k}`,
      at: { x: 300, y: 300 - k * 18 },
      w: 80,
      h: 16,
      forced: true,
    }));
    const labels = [...crowd, { id: "late", at: { x: 300, y: 300 }, w: 80, h: 16, forced: false }];
    const first = placeScreenLabels(labels, [], view);
    expect(first.has("late")).toBe(false);
    expect([...placeScreenLabels(labels, [], view).keys()]).toEqual([...first.keys()]);
  });

  it("keeps optional labels off obstacles and inside the view", () => {
    const placed = placeScreenLabels(
      [
        { id: "under", at: { x: 300, y: 300 }, w: 60, h: 16, forced: false },
        { id: "off", at: { x: 900, y: 300 }, w: 60, h: 16, forced: false },
      ],
      // Tall enough that every raised spot is still on it.
      [{ x: 250, y: 150, w: 120, h: 220 }],
      view,
    );
    expect(placed.size).toBe(0);
  });

  it("never lets the popover cover the selected object's label, flipping when there is no room", () => {
    const size = { w: 220, h: 120 };
    const label = { x: 360, y: 260, w: 80, h: 16 };
    const right = placePopover({ x: 400, y: 300 }, size, label, view);
    expect(overlap(right, label)).toBe(false);
    expect(right.x + right.w).toBeLessThanOrEqual(view.w);
    // Near the right edge it flips to the left of the object.
    const edgeLabel = { x: 700, y: 260, w: 80, h: 16 };
    const flipped = placePopover({ x: 740, y: 300 }, size, edgeLabel, view);
    expect(overlap(flipped, edgeLabel)).toBe(false);
    expect(flipped.x + flipped.w).toBeLessThanOrEqual(740);
  });
});
