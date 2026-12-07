import type { Movement, SpaceMarkup } from "@torvel/contracts";
import { beltPolyline } from "./belt-geometry.ts";
import type { FloorLayout, Footprint, ModelDocument, XY } from "./types.ts";

/** Room left between the floor's far edges and what stands nearest them, metres. */
const MARGIN = 2;
/** Room beyond a rail node, for the ballast and a train standing at the end of the line. */
const RAIL_MARGIN = 4;
/** The smallest floor, metres a side. */
const MIN = 10;

/**
 * How far the floor must reach (from the origin) to hold every footprint, belt, wall, area,
 * network and movement shape, with a margin.
 */
export function floorExtent({
  footprints,
  space,
  movement,
  yards,
}: {
  footprints: Readonly<Record<string, Footprint>>;
  space: SpaceMarkup;
  movement: Movement | undefined;
  /** Rail yards, whose tracks run between these nodes (floor-plan metres). */
  yards: readonly { readonly nodes: readonly XY[] }[];
}): { w: number; d: number } {
  let w = MIN;
  let d = MIN;
  const reach = (x: number, y: number) => {
    w = Math.max(w, x + MARGIN);
    d = Math.max(d, y + MARGIN);
  };
  for (const f of Object.values(footprints)) {
    const half = Math.max(f.w, f.d) / 2;
    reach(f.x + half, f.y + half);
  }
  for (const b of space.belts) for (const p of beltPolyline(b)) reach(p.x + b.width, p.y + b.width);
  for (const n of space.networks) {
    for (const p of n.nodes) reach(p.x, p.y);
    for (const s of n.segments) if (s.kind === "path") for (const p of s.via) reach(p.x, p.y);
  }
  for (const wall of space.walls) for (const p of wall.points) reach(p.x, p.y);
  for (const a of space.areas) for (const p of a.polygon) reach(p.x, p.y);
  for (const wall of movement?.pedestrians?.walls ?? []) for (const [x, y] of wall) reach(x, y);
  for (const a of movement?.pedestrians?.areas ?? []) for (const [x, y] of a.polygon) reach(x, y);
  for (const r of movement?.traffic?.roads ?? []) for (const [x, y] of r.points) reach(x, y);
  for (const y of yards)
    for (const n of y.nodes) reach(n.x + RAIL_MARGIN - MARGIN, n.y + RAIL_MARGIN - MARGIN);
  return { w, d };
}

/**
 * The document with its floor grown, never shrunk, to hold everything on it. Returns the same
 * document when it already fits, so a no-op edit stays a no-op.
 */
export function fitFloor(doc: ModelDocument): ModelDocument {
  const need = floorExtent({
    footprints: doc.layout.footprints,
    space: doc.space,
    movement: doc.movement,
    yards: Object.values(doc.blocks).filter((b) => b.kind === "railYard"),
  });
  const width = Math.max(doc.layout.width, Math.ceil(need.w));
  const depth = Math.max(doc.layout.depth, Math.ceil(need.d));
  if (width === doc.layout.width && depth === doc.layout.depth) return doc;
  const layout: FloorLayout = { ...doc.layout, width, depth };
  return { ...doc, layout };
}
