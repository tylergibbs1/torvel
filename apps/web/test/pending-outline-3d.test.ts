/**
 * UI-ARCHITECTURE §10.3 in 3D: a block a waiting agent proposal would change gets the same
 * dashed amber footprint outline as on the plan, outside the footprint, turned with the machine.
 */
import { describe, expect, it } from "vitest";
import { sampleDocument } from "../src/data/mock/sample-line.ts";
import { floorToWorld } from "../src/workspace/three/framing.ts";
import { PENDING_PAD, pendingRings } from "../src/workspace/three/pending-outline.ts";

const doc = sampleDocument();

describe("3D pending-change outline", () => {
  it("draws one closed ring per pending block that has a footprint, and none for the rest", () => {
    const a = doc.order[0] as string;
    const b = doc.order[1] as string;
    const rings = pendingRings(doc.layout, new Set([a, b, "no-such-block"]));
    expect(rings.map((r) => r.id)).toEqual([a, b]);
    for (const r of rings) {
      expect(r.points).toHaveLength(5);
      expect(r.points[0]).toEqual(r.points[4]);
    }
    expect(pendingRings(doc.layout, new Set())).toEqual([]);
  });

  it("sits PENDING_PAD outside the footprint, on the floor, around the machine's centre", () => {
    const id = doc.order[0] as string;
    const fp = doc.layout.footprints[id];
    if (!fp) throw new Error("sample block has a footprint");
    const layout = {
      ...doc.layout,
      footprints: { [id]: { ...fp, rotation: 0 } },
    };
    const [ring] = pendingRings(layout, new Set([id]));
    if (!ring) throw new Error("ring");
    const [cx, , cz] = floorToWorld(layout, fp);
    const xs = ring.points.map((p) => p[0]);
    const zs = ring.points.map((p) => p[2]);
    expect(Math.max(...xs) - cx).toBeCloseTo(fp.w / 2 + PENDING_PAD);
    expect(cx - Math.min(...xs)).toBeCloseTo(fp.w / 2 + PENDING_PAD);
    expect(Math.max(...zs) - cz).toBeCloseTo(fp.d / 2 + PENDING_PAD);
    for (const p of ring.points) expect(p[1]).toBeGreaterThan(0);
  });

  it("turns with the machine: a 90° footprint swaps its width and depth", () => {
    const id = doc.order[0] as string;
    const fp = doc.layout.footprints[id];
    if (!fp) throw new Error("sample block has a footprint");
    const layout = {
      ...doc.layout,
      footprints: { [id]: { ...fp, w: 4, d: 2, rotation: 90 } },
    };
    const [ring] = pendingRings(layout, new Set([id]));
    if (!ring) throw new Error("ring");
    const xs = ring.points.map((p) => p[0]);
    const zs = ring.points.map((p) => p[2]);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(2 + 2 * PENDING_PAD);
    expect(Math.max(...zs) - Math.min(...zs)).toBeCloseTo(4 + 2 * PENDING_PAD);
  });
});
