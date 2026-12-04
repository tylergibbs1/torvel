import { METRES_PER_LENGTH_UNIT, type RackStructure } from "@torvel/contracts";
import { aisleGrid, type Slot, slotsOf } from "@torvel/model";

/**
 * A rack drawn at its real size, centred on its footprint: aisles across the footprint's depth,
 * bays along its width (packages/model/src/storage/geometry.ts gives the slots). Local metres:
 * x along the width, z across the depth, y up.
 */

const metres = (l: { value: number; unit: keyof typeof METRES_PER_LENGTH_UNIT }) =>
  l.value * METRES_PER_LENGTH_UNIT[l.unit];

/** Height of one stacked load in a floor lane, metres. */
const LOAD_HEIGHT = 1.2;
/** A shelf's beam, metres: loads stand on it. */
export const BEAM = 0.1;

export interface RackFrame {
  readonly length: number;
  readonly depth: number;
  readonly pitch: number;
  readonly aisle: number;
  /** Depth one load takes, metres. */
  readonly load: number;
  /** Top of the highest shelf, metres. */
  readonly height: number;
  readonly slots: readonly Slot[];
}

export function rackFrame(s: RackStructure): RackFrame {
  const { pitch, length } = aisleGrid(s);
  const slots = slotsOf(s);
  if (s.kind === "rack")
    return {
      length,
      depth: s.aisles * pitch,
      pitch,
      aisle: metres(s.aisleWidth),
      load: metres(s.faceDepth) / (s.deep === "double" ? 2 : 1),
      height: s.levels * metres(s.levelHeight),
      slots,
    };
  return {
    length,
    depth: s.aisles * pitch,
    pitch,
    aisle: metres(s.aisleWidth),
    load: metres(s.loadDepth),
    height: s.stack * LOAD_HEIGHT,
    slots,
  };
}

/** Where the `k`-th load of slot `spot` stands: [x, y, z] local, on its shelf or lane. */
export function slotPlace(
  s: RackStructure,
  f: RackFrame,
  spot: number,
  k: number,
): [number, number, number] | null {
  const slot = f.slots[spot];
  if (slot === undefined) return null;
  const stack = s.kind === "floor" ? s.stack : 1;
  const deep = Math.floor(k / stack);
  const up = (k % stack) * LOAD_HEIGHT;
  const places = s.kind === "floor" ? s.laneDepth : slot.capacity;
  const out = f.aisle / 2 + f.load * (Math.min(deep, places - 1) + 0.5);
  const across = slot.x + (slot.side === 0 ? -out : out);
  return [
    -f.length / 2 + slot.y,
    slot.z + up + (slot.z > 0 ? BEAM : 0),
    -f.depth / 2 + f.pitch / 2 + across,
  ];
}

/** Uprights at every bay boundary (at most about 40 per face) and a beam under each shelf. */
export function rackOutline(
  s: RackStructure,
  f: RackFrame,
): {
  posts: { x: number; z: number; d: number }[];
  beams: { y: number; z: number; d: number }[];
} {
  const posts: { x: number; z: number; d: number }[] = [];
  const beams: { y: number; z: number; d: number }[] = [];
  const bays = s.kind === "rack" ? s.bays : s.lanes;
  const bay = f.length / bays;
  const every = Math.max(1, Math.ceil(bays / 40));
  const faceDepth = s.kind === "rack" ? f.load * (s.deep === "double" ? 2 : 1) : 0;
  for (let a = 0; a < s.aisles; a++)
    for (const side of [-1, 1]) {
      const z = -f.depth / 2 + f.pitch / 2 + a * f.pitch + side * (f.aisle / 2 + faceDepth / 2);
      if (s.kind === "floor") continue;
      for (let b = 0; b <= bays; b += every)
        posts.push({ x: -f.length / 2 + b * bay, z, d: faceDepth });
      if (bays % every !== 0) posts.push({ x: f.length / 2, z, d: faceDepth });
      for (let l = 1; l <= s.levels; l++)
        beams.push({ y: (l * f.height) / s.levels, z, d: faceDepth });
    }
  return { posts, beams };
}

/** One straight line of a plan drawing, local metres: [x0, z0, x1, z1]. */
export type PlanLine = readonly [number, number, number, number];

/**
 * The rack seen from above: an outline round every face (shelving or floor lanes) and a line at
 * every bay or lane boundary, so the aisles read as the gaps between faces.
 */
export function rackPlan(s: RackStructure, f: RackFrame): PlanLine[] {
  const lines: PlanLine[] = [];
  const bays = s.kind === "rack" ? s.bays : s.lanes;
  const bay = f.length / bays;
  const every = Math.max(1, Math.ceil(bays / 40));
  const faceDepth =
    s.kind === "rack" ? f.load * (s.deep === "double" ? 2 : 1) : f.load * s.laneDepth;
  const x0 = -f.length / 2;
  const x1 = f.length / 2;
  for (let a = 0; a < s.aisles; a++)
    for (const side of [-1, 1]) {
      const inner = -f.depth / 2 + f.pitch / 2 + a * f.pitch + (side * f.aisle) / 2;
      const outer = inner + side * faceDepth;
      lines.push([x0, inner, x1, inner], [x0, outer, x1, outer]);
      for (let b = 0; b <= bays; b += every) lines.push([x0 + b * bay, inner, x0 + b * bay, outer]);
      if (bays % every !== 0) lines.push([x1, inner, x1, outer]);
    }
  return lines;
}
