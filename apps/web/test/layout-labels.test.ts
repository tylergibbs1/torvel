import { describe, expect, it } from "vitest";
import { sampleDocument } from "../src/data/mock/sample-line.ts";
import { type Box, type Obstacle, placeLabels } from "../src/workspace/layout/labels.ts";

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

describe("floor label placement", () => {
  it("names every block in the sample, including the narrow Pass? router", () => {
    for (const s of [12, 18, 30]) {
      const doc = sampleDocument();
      const footprints = sampleFootprints(s);
      const placed = placeLabels(
        footprints.map((f) => ({ id: f.id, text: doc.blocks[f.id]?.name ?? "", anchor: f.box })),
        footprints,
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
    const [label] = placeLabels([{ id: "a", text: "Cutting", anchor }], [{ id: "a", box: anchor }]);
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
    const [label] = placeLabels([{ id: "a", text: "Pass?", anchor }], walls);
    expect(label?.leader).toBeDefined();
    for (const wall of walls.slice(1)) expect(overlaps(label?.box as Box, wall.box)).toBe(false);
  });

  it("keeps later labels off fixed ones such as area names", () => {
    const anchor = { x: 100, y: 100, w: 60, h: 40 };
    const area = { x: 80, y: 80, w: 120, h: 18 };
    const [label] = placeLabels(
      [{ id: "a", text: "Cutting", anchor }],
      [{ id: "a", box: anchor }],
      [area],
    );
    expect(overlaps(label?.box as Box, area)).toBe(false);
  });
});
