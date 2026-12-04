import { describe, expect, it } from "vitest";
import {
  type Box,
  placePopover,
  placeScreenLabels,
  type ScreenLabel,
} from "../src/workspace/canvas/label-policy.ts";

const view = { w: 800, h: 600 };
/** A label whose name sits 22 px above its object's top (`at` is the name's bottom-centre). */
const label = (
  id: string,
  x: number,
  y: number,
  o: { w?: number; priority?: number; forced?: boolean } = {},
): ScreenLabel => ({
  id,
  at: { x, y },
  anchor: { x, y: y + 22 },
  w: o.w ?? 80,
  h: 16,
  priority: o.priority ?? 0,
  forced: o.forced ?? false,
});
const overlap = (a: Box, b: Box) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

describe("label policy", () => {
  it("raises a colliding name on a longer stem instead of dropping it", () => {
    // Regression: "Quality decision" (a small router between Inspection and Scrap) collided
    // with its neighbours' names in 3D and was dropped, so the block had no name on screen.
    const placed = placeScreenLabels(
      [label("a", 100, 100), label("b", 150, 102, { forced: true }), label("c", 400, 100)],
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
    const crowd = [0, 1, 2, 3, 4].map((k) => label(`f${k}`, 300, 300 - k * 18, { forced: true }));
    const labels = [...crowd, label("late", 300, 300)];
    const first = placeScreenLabels(labels, [], view);
    expect(first.has("late")).toBe(false);
    expect([...placeScreenLabels(labels, [], view).keys()]).toEqual([...first.keys()]);
  });

  it("keeps optional labels off obstacles and inside the view", () => {
    const placed = placeScreenLabels(
      [label("under", 300, 300, { w: 60 }), label("off", 900, 300, { w: 60 })],
      // Tall enough that every raised spot is still on it.
      [{ x: 250, y: 150, w: 120, h: 220 }],
      view,
    );
    expect(placed.size).toBe(0);
  });

  it("gives a contested spot to the higher priority, whatever the input order", () => {
    // Three rows of names to the left leave one free row above them for one name.
    const crowd = [0, 1, 2].map((k) => label(`f${k}`, 300, 300 - k * 22, { forced: true }));
    const placed = placeScreenLabels(
      [
        ...crowd,
        label("small", 350, 300, { priority: 1 }),
        label("busy", 345, 300, { priority: 9 }),
      ],
      [],
      view,
    );
    expect(placed.has("busy")).toBe(true);
    expect(placed.has("small")).toBe(false);
  });

  it("keeps names off other callouts' stems and dots, not only off their names", () => {
    // Regression (3D, production line): "Assembly buffer" sat on the dot and stem of "Rework
    // return", and "Assembly" on the stem of "Assembly buffer", so the names read as one tangle.
    const labels = [
      label("rework", 469, 377, { w: 98, priority: 2 }),
      label("buffer", 445, 407, { w: 112, priority: 2 }),
      label("assembly", 572, 400, { w: 68, priority: 2 }),
      label("rework2", 573, 351, { w: 52, priority: 2 }),
    ];
    const placed = placeScreenLabels(labels, [], view);
    const callout = (l: ScreenLabel, b: Box): Box[] => [
      b,
      { x: l.anchor.x - 1, y: b.y + b.h, w: 2, h: l.anchor.y - b.y - b.h },
      { x: l.anchor.x - 3, y: l.anchor.y - 3, w: 6, h: 6 },
    ];
    const shown = labels.filter((l) => placed.has(l.id));
    expect(shown.length).toBeGreaterThanOrEqual(3);
    for (const a of shown)
      for (const b of shown) {
        if (a === b) continue;
        const name = placed.get(a.id) as Box;
        for (const part of callout(b, placed.get(b.id) as Box))
          expect(overlap(name, part), `${a.id} over ${b.id}`).toBe(false);
      }
  });

  it("holds what it showed last frame: a shown name keeps its row, a hidden one needs room", () => {
    // Orbiting moves b a few pixels right each frame; it stays on the row it rose to instead of
    // dropping back the moment it could, which made names jump up and down while orbiting.
    const a = label("a", 300, 300);
    const first = placeScreenLabels([a, label("b", 360, 300)], [], view);
    const raised = first.get("b") as Box;
    expect(raised.y + raised.h).toBeLessThan(284);
    const held = placeScreenLabels([a, label("b", 370, 300)], [], view, first);
    expect(held.get("b")?.y).toBe(raised.y);
    const clearOfA = placeScreenLabels([a, label("b", 385, 300)], [], view, held);
    expect(clearOfA.get("b")?.y).toBe(raised.y);
    // Panning moves every anchor; the row is held, not the pixel position.
    const panned = placeScreenLabels(
      [label("a", 300, 290), label("b", 385, 290)],
      [],
      view,
      clearOfA,
    );
    expect(panned.get("b")?.y).toBe(raised.y - 10);
    // A name hidden last frame comes back only with clear air around it, not at the first pixel.
    const crowd = [0, 1, 2, 3].map((k) => label(`f${k}`, 300, 300 - k * 18, { forced: true }));
    const hiddenFirst = placeScreenLabels([...crowd, label("late", 380, 300)], [], view);
    expect(hiddenFirst.has("late")).toBe(false);
    const nudged = placeScreenLabels([...crowd, label("late", 382, 300)], [], view, hiddenFirst);
    expect(nudged.has("late")).toBe(false);
    const clear = placeScreenLabels([...crowd, label("late", 400, 300)], [], view, hiddenFirst);
    expect(clear.has("late")).toBe(true);
    // And once shown, it stays at the spot where a newcomer would not have been let in.
    expect(
      placeScreenLabels([...crowd, label("late", 382, 300)], [], view, clear).has("late"),
    ).toBe(true);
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
