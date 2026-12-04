import { describe, expect, it } from "vitest";
import { sampleDocument } from "../src/data/mock/sample-line.ts";
import { handleObstacles, planFloorLabels } from "../src/workspace/layout/floor-labels.ts";
import { type Box, type Obstacle, placeLabels } from "../src/workspace/layout/labels.ts";
import { fitPlan, floorBounds } from "../src/workspace/three/framing.ts";

const overlaps = (a: Box, b: Box) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** The sample floor's footprints in screen px at `s` px per metre. */
function sampleFootprints(s: number): Obstacle[] {
  const doc = sampleDocument();
  return doc.order.flatMap((id) => {
    const fp = doc.layout.footprints[id];
    if (!fp) return [];
    return [
      { id, box: { x: (fp.x - fp.w / 2) * s, y: (fp.y - fp.d / 2) * s, w: fp.w * s, h: fp.d * s } },
    ];
  });
}

/** A canvas large enough that only the cases about its edges reach them. */
const VIEW = { w: 4000, h: 4000 };

describe("floor label placement", () => {
  it("names every block in the sample, including the narrow Pass? router", () => {
    for (const s of [12, 18, 30]) {
      const doc = sampleDocument();
      const footprints = sampleFootprints(s);
      const placed = placeLabels(
        footprints.map((f) => ({ id: f.id, text: doc.blocks[f.id]?.name ?? "", anchor: f.box })),
        footprints,
        VIEW,
      );
      expect(placed.map((l) => l.text)).toContain("Pass?");
      expect(placed).toHaveLength(footprints.length);
      // No label covers another label or a footprint other than its own.
      placed.forEach((a, i) => {
        for (const b of placed.slice(i + 1)) expect(overlaps(a.box, b.box)).toBe(false);
        for (const f of footprints)
          if (f.id !== a.id) expect(overlaps(a.box, f.box), `${a.text} on ${f.id}`).toBe(false);
      });
    }
  });

  it("puts a label above its object when there is room", () => {
    const anchor = { x: 100, y: 100, w: 60, h: 40 };
    const [label] = placeLabels(
      [{ id: "a", text: "Cutting", anchor }],
      [{ id: "a", box: anchor }],
      VIEW,
    );
    if (!label) throw new Error("one label per request");
    expect(label.box.y + label.box.h).toBeLessThanOrEqual(anchor.y);
    expect(label?.leader).toBeUndefined();
  });

  it("steps out with a leader line when the spots next to the object are taken", () => {
    const anchor = { x: 100, y: 100, w: 20, h: 20 };
    // Neighbours hug the object on every side.
    const walls: Obstacle[] = [
      { id: "a", box: anchor },
      { id: "n", box: { x: 0, y: 80, w: 300, h: 19 } },
      { id: "s", box: { x: 0, y: 121, w: 300, h: 19 } },
      { id: "e", box: { x: 121, y: 95, w: 200, h: 30 } },
      { id: "w", box: { x: 0, y: 95, w: 99, h: 30 } },
    ];
    const [label] = placeLabels([{ id: "a", text: "Pass?", anchor }], walls, VIEW);
    expect(label?.leader).toBeDefined();
    for (const wall of walls.slice(1)) expect(overlaps(label?.box as Box, wall.box)).toBe(false);
  });

  it("keeps later labels off fixed ones such as area names", () => {
    const anchor = { x: 100, y: 100, w: 60, h: 40 };
    const area = { x: 80, y: 80, w: 120, h: 18 };
    const [label] = placeLabels(
      [{ id: "a", text: "Cutting", anchor }],
      [{ id: "a", box: anchor }],
      VIEW,
      [area],
    );
    expect(overlaps(label?.box as Box, area)).toBe(false);
  });

  it("never picks a spot off the canvas when a leader spot inside it is free", () => {
    // Regression: "Raw material arrivals" by the left edge, its neighbour hugging it on the
    // right, above and below. The only free spot beside it was left, off the canvas, so the
    // label was placed there and then dropped as cut off, though a leader spot above was free.
    const anchor = { x: 20, y: 200, w: 40, h: 40 };
    const neighbour = { x: 64, y: 190, w: 80, h: 60 };
    const view = { w: 600, h: 500 };
    const [label] = placeLabels(
      [{ id: "a", text: "Raw material arrivals", anchor, optional: true }],
      [
        { id: "a", box: anchor },
        { id: "b", box: neighbour },
      ],
      view,
    );
    if (!label) throw new Error("the name has a free spot inside the canvas");
    expect(label.box.x).toBeGreaterThanOrEqual(0);
    expect(label.box.x + label.box.w).toBeLessThanOrEqual(view.w);
    expect(overlaps(label.box, neighbour)).toBe(false);
  });

  it("drops an optional label that has no free spot instead of laying it over a footprint", () => {
    const anchor = { x: 100, y: 100, w: 20, h: 20 };
    // Every candidate spot, out to the last leader step, is covered by a neighbour.
    const walls: Obstacle[] = [
      { id: "a", box: anchor },
      { id: "block", box: { x: -200, y: -300, w: 600, h: 399 } },
      { id: "block2", box: { x: -200, y: 121, w: 600, h: 300 } },
      { id: "e", box: { x: 121, y: 95, w: 200, h: 30 } },
      { id: "w", box: { x: 0, y: 95, w: 99, h: 30 } },
    ];
    expect(
      placeLabels([{ id: "a", text: "Assembly operators", anchor, optional: true }], walls, VIEW),
    ).toEqual([]);
    // A forced (hovered or selected) label is still named.
    expect(
      placeLabels([{ id: "a", text: "Assembly operators", anchor }], walls, VIEW),
    ).toHaveLength(1);
  });
});

describe("the Labels toggle on the plan", () => {
  const doc = sampleDocument();
  const views = [
    { w: 975, h: 585 },
    { w: 719, h: 505 },
  ];
  const base = { doc, selected: new Set<string>(), hovered: null, handled: null };

  // Regression: the toggle showed pressed while the default view (17 px/m) named nothing.
  it("names blocks at the default view when on, and none when off", () => {
    for (const size of views) {
      const v = fitPlan(floorBounds(doc.layout), size);
      const on = planFloorLabels({ ...base, v, size, labelsOn: true });
      expect(on.labels.length, `${size.w}px`).toBeGreaterThanOrEqual(doc.order.length / 2);
      expect(planFloorLabels({ ...base, v, size, labelsOn: false }).labels).toHaveLength(0);
    }
  });

  // Regression: the selected name sat on the top edge, cut by the n handle and the knob stem.
  it("keeps the selected name clear of its own handles and rotation knob", () => {
    for (const size of views) {
      const v = fitPlan(floorBounds(doc.layout), size);
      for (const id of doc.order) {
        const fp = doc.layout.footprints[id];
        if (!fp) continue;
        const plan = planFloorLabels({
          ...base,
          v,
          size,
          labelsOn: true,
          selected: new Set([id]),
          handled: fp,
        });
        const label = plan.labels.find((l) => l.id === id);
        if (!label) throw new Error(`${id} is selected, so it is named`);
        for (const h of handleObstacles(fp, v))
          expect(overlaps(label.box, h.box), `${id} vs ${h.id}`).toBe(false);
      }
    }
  });
});
