import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Box3, type BufferAttribute } from "three";
import { describe, expect, it } from "vitest";
import { sampleDocument } from "../src/data/mock/sample-line.ts";
import type { Block } from "../src/data/types.ts";
import { entityShapes } from "../src/workspace/three/entity-meshes.ts";
import { machineParts } from "../src/workspace/three/machine-parts.ts";
import {
  PACK_MESHES,
  type PackMesh,
  packGeometry,
  packUrl,
  parsePackMesh,
} from "../src/workspace/three/mesh-pack.ts";
import { SURFACE } from "../src/workspace/three/motion/place.ts";

const assets = join(import.meta.dirname, "../src/workspace/three/assets");
const parse = async (name: PackMesh) => {
  const buf = readFileSync(join(assets, `${name}.glb`));
  const g = await parsePackMesh(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  if (!g) throw new Error(`${name} did not parse`);
  return g;
};
const bounds = (g: { getAttribute(n: string): unknown }) =>
  new Box3().setFromBufferAttribute(g.getAttribute("position") as BufferAttribute);

describe("mesh pack", () => {
  it("ships every mesh the view names, each small, on the floor and centred", async () => {
    for (const name of PACK_MESHES) {
      expect(packUrl(name), name).not.toBeNull();
      const g = await parse(name);
      const b = bounds(g.body);
      if (g.shade) b.union(bounds(g.shade));
      expect(b.min.y, name).toBeCloseTo(0, 2);
      expect(Math.abs(b.min.x + b.max.x), name).toBeLessThan(0.2);
      expect(g.body.index?.count ?? 0, name).toBeLessThan(3 * 10_000);
    }
  });

  it("draws nothing for a pack shape until its mesh has loaded", async () => {
    expect(packGeometry({}, "pallet")).toBeNull();
    const pallet = await parse("pallet");
    expect(packGeometry({ pallet }, "pallet")).toBe(pallet.body);
    expect(packGeometry({ pallet }, "pallet.shade")).toBe(pallet.shade);
  });

  it("keeps the parametric entity and carrier when the pack is absent", () => {
    const shapes = entityShapes({});
    expect(shapes.entityLit).toBe(false);
    expect(shapes.carrierShade).toBeNull();
    expect(shapes.deck).toBe(SURFACE.carrier);
  });

  it("puts the load on the forklift's forks and sizes the tote like the parametric one", async () => {
    const shapes = entityShapes({ tote: await parse("tote"), forklift: await parse("forklift") });
    expect(shapes.entityLit).toBe(true);
    // Forks are low: the load rides just above the floor, not on a robot's deck.
    expect(shapes.deck).toBeGreaterThan(0.02);
    expect(shapes.deck).toBeLessThan(0.2);
    // The middle of the forks is at the origin, so the truck body is behind it (-x).
    const truck = bounds(shapes.carrierBody);
    expect(truck.max.x).toBeGreaterThan(0.4);
    expect(truck.max.x).toBeLessThan(0.7);
    expect(truck.min.x).toBeLessThan(-1);
    const tote = bounds(shapes.entity);
    expect(tote.max.x - tote.min.x).toBeCloseTo(0.42, 1);
    expect(tote.max.x - tote.min.x).toBeGreaterThan(tote.max.z - tote.min.z);
  });

  it("loads pallets only onto docks big enough to hold them", () => {
    const doc = sampleDocument();
    const source = Object.values(doc.blocks).find((b): b is Block => b.kind === "source");
    if (!source) throw new Error("sample has no source");
    const shapes = (w: number, d: number) => machineParts(source, w, d).map((p) => p.shape);
    expect(shapes(3, 2)).toContain("pallet");
    expect(shapes(3, 2)).toContain("tote");
    expect(shapes(1.5, 1)).not.toContain("pallet");
    // The dock itself never depends on the pack.
    expect(shapes(1.5, 1).length).toBeGreaterThan(5);
  });
});
