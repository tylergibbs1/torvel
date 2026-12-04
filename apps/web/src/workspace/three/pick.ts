import { beltPolyline } from "../../data/belt-geometry.ts";
import { elevationOf } from "../../data/space.ts";
import type { ModelDocument } from "../../data/types.ts";
import { floorToWorld, type Vec3 } from "./framing.ts";
import { lightPole, lightPosition, machineParts } from "./machine-parts.ts";
import { SURFACE } from "./motion/place.ts";

/**
 * 3D picking as plain maths: each machine is an oriented box standing on the floor, kept in a
 * uniform floor grid, and a pointer ray walks the grid cells it crosses (nearest first) testing
 * only the boxes in them. No GPU, no scene graph: hover and click in the 3D view both call
 * `pickBlock`, so what hover shows is what a click selects, and tests can aim rays directly.
 */

/** A machine's pick volume: footprint-sized, from the floor to its top, turned like the machine. */
export interface PickBox {
  readonly id: string;
  /** World x, z of the footprint centre. */
  readonly centre: readonly [number, number];
  /** Half width (local x) and half depth (local z), metres. */
  readonly half: readonly [number, number];
  /** Height of the floor it stands on (its level's elevation), metres. */
  readonly bottom: number;
  /** Height of the highest part above the ground floor, metres. */
  readonly top: number;
  /** Turn about +y in radians, the footprint's rotation (world = centre + R(turn) · local). */
  readonly turn: number;
}

/** A world-space ray; `dir` is a unit vector. */
export interface Ray {
  readonly origin: Vec3;
  readonly dir: Vec3;
}

export interface PickIndex {
  readonly boxes: readonly PickBox[];
  readonly cell: number;
  readonly minX: number;
  readonly minZ: number;
  readonly cols: number;
  readonly rows: number;
  readonly top: number;
  /** Box indices per cell, row-major. */
  readonly cells: readonly (readonly number[])[];
}

const LIGHT_SIZE = 0.22;
const DEFAULT_CELL = 4;

/** Pick boxes along drawn belts, about this long each, metres. */
const BELT_PIECE = 0.5;

/**
 * One pick box per machine the 3D view draws (blocks on a floor path are drawn by the path),
 * and a run of boxes along each drawn belt, from its floor to the surface items ride on.
 */
export function pickBoxes(doc: ModelDocument): PickBox[] {
  const out: PickBox[] = [];
  for (const belt of doc.space.belts) {
    if (!doc.blocks[belt.id]) continue;
    const bottom = elevationOf(doc.space.levels, belt.level);
    const line = beltPolyline(belt, BELT_PIECE);
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1] as (typeof line)[number];
      const b = line[i] as (typeof line)[number];
      const [x, , z] = floorToWorld(doc.layout, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
      out.push({
        id: belt.id,
        centre: [x, z],
        half: [Math.hypot(b.x - a.x, b.y - a.y) / 2, belt.width / 2],
        bottom,
        top: bottom + SURFACE.conveyor,
        turn: Math.atan2(b.y - a.y, b.x - a.x),
      });
    }
  }
  for (const id of doc.order) {
    const block = doc.blocks[id];
    const fp = doc.layout.footprints[id];
    if (!block || !fp) continue;
    const parts = machineParts(block, fp.w, fp.d);
    if (parts.length === 0) continue;
    const pole = lightPole(block, fp.w, fp.d);
    let top = 0;
    for (const p of pole ? [...parts, pole] : parts) top = Math.max(top, p.pos[1] + p.scale[1] / 2);
    const light = lightPosition(block, fp.w, fp.d);
    if (light) top = Math.max(top, light[1] + LIGHT_SIZE / 2);
    const [x, , z] = floorToWorld(doc.layout, fp);
    const bottom = elevationOf(doc.space.levels, fp.level);
    out.push({
      id,
      centre: [x, z],
      half: [fp.w / 2, fp.d / 2],
      bottom,
      top: bottom + top,
      turn: (fp.rotation * Math.PI) / 180,
    });
  }
  return out;
}

/** World x/z half extents of a turned box. */
function extents(b: PickBox): [number, number] {
  const c = Math.abs(Math.cos(b.turn));
  const s = Math.abs(Math.sin(b.turn));
  return [c * b.half[0] + s * b.half[1], s * b.half[0] + c * b.half[1]];
}

export function buildPickIndex(
  boxes: readonly PickBox[],
  options: { readonly cell?: number } = {},
): PickIndex {
  const cell = options.cell ?? DEFAULT_CELL;
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  let top = 0;
  for (const b of boxes) {
    const [ex, ez] = extents(b);
    minX = Math.min(minX, b.centre[0] - ex);
    maxX = Math.max(maxX, b.centre[0] + ex);
    minZ = Math.min(minZ, b.centre[1] - ez);
    maxZ = Math.max(maxZ, b.centre[1] + ez);
    top = Math.max(top, b.top);
  }
  if (boxes.length === 0)
    return { boxes, cell, minX: 0, minZ: 0, cols: 0, rows: 0, top, cells: [] };
  const cols = Math.max(1, Math.ceil((maxX - minX) / cell));
  const rows = Math.max(1, Math.ceil((maxZ - minZ) / cell));
  const cells: number[][] = Array.from({ length: cols * rows }, () => []);
  const col = (x: number) => Math.min(cols - 1, Math.max(0, Math.floor((x - minX) / cell)));
  const row = (z: number) => Math.min(rows - 1, Math.max(0, Math.floor((z - minZ) / cell)));
  boxes.forEach((b, i) => {
    const [ex, ez] = extents(b);
    for (let r = row(b.centre[1] - ez); r <= row(b.centre[1] + ez); r++)
      for (let c = col(b.centre[0] - ex); c <= col(b.centre[0] + ex); c++)
        cells[r * cols + c]?.push(i);
  });
  return { boxes, cell, minX, minZ, cols, rows, top, cells };
}

/** Ray parameter interval inside [lo, hi] along one axis, intersected with [t0, t1]. */
function slab(o: number, d: number, lo: number, hi: number, t0: number, t1: number) {
  if (Math.abs(d) < 1e-12) return o < lo || o > hi ? null : ([t0, t1] as const);
  let a = (lo - o) / d;
  let b = (hi - o) / d;
  if (a > b) [a, b] = [b, a];
  const near = Math.max(t0, a);
  const far = Math.min(t1, b);
  return near > far ? null : ([near, far] as const);
}

/** Distance along `ray` to `b`, or null when it misses. */
function hitBox(ray: Ray, b: PickBox): number | null {
  const cos = Math.cos(b.turn);
  const sin = Math.sin(b.turn);
  const ox = ray.origin[0] - b.centre[0];
  const oz = ray.origin[2] - b.centre[1];
  // World to footprint-local: the inverse turn.
  const lox = ox * cos + oz * sin;
  const loz = -ox * sin + oz * cos;
  const ldx = ray.dir[0] * cos + ray.dir[2] * sin;
  const ldz = -ray.dir[0] * sin + ray.dir[2] * cos;
  const x = slab(lox, ldx, -b.half[0], b.half[0], 0, Infinity);
  if (!x) return null;
  const y = slab(ray.origin[1], ray.dir[1], b.bottom, b.top, x[0], x[1]);
  if (!y) return null;
  const z = slab(loz, ldz, -b.half[1], b.half[1], y[0], y[1]);
  return z ? z[0] : null;
}

/** Id of the nearest machine `ray` hits, or null. */
export function pickBlock(index: PickIndex, ray: Ray): string | null {
  if (index.cols === 0) return null;
  const [ox, oy, oz] = ray.origin;
  const [dx, dy, dz] = ray.dir;
  const { cell, minX, minZ, cols, rows } = index;
  // Only the stretch of the ray over the grid and below the tallest box can hit anything.
  const sx = slab(ox, dx, minX, minX + cols * cell, 0, Infinity);
  const sy = sx && slab(oy, dy, 0, index.top, sx[0], sx[1]);
  const span = sy && slab(oz, dz, minZ, minZ + rows * cell, sy[0], sy[1]);
  if (!span) return null;
  const [t0, t1] = span;
  const clamp = (v: number, n: number) => Math.min(n - 1, Math.max(0, v));
  let c = clamp(Math.floor((ox + dx * t0 - minX) / cell), cols);
  let r = clamp(Math.floor((oz + dz * t0 - minZ) / cell), rows);
  const stepC = Math.sign(dx);
  const stepR = Math.sign(dz);
  const edge = (i: number, step: number, o: number, d: number, min: number) =>
    step === 0 ? Infinity : (min + (step > 0 ? i + 1 : i) * cell - o) / d;
  let nextC = edge(c, stepC, ox, dx, minX);
  let nextR = edge(r, stepR, oz, dz, minZ);
  const deltaC = stepC === 0 ? Infinity : cell / Math.abs(dx);
  const deltaR = stepR === 0 ? Infinity : cell / Math.abs(dz);
  const tested = new Set<number>();
  let best: { id: string; t: number } | null = null;
  for (;;) {
    for (const i of index.cells[r * cols + c] ?? []) {
      if (tested.has(i)) continue;
      tested.add(i);
      const b = index.boxes[i] as PickBox;
      const t = hitBox(ray, b);
      if (t !== null && (best === null || t < best.t)) best = { id: b.id, t };
    }
    const exit = Math.min(nextC, nextR);
    // Everything in later cells lies further along the ray than this cell's exit.
    if ((best !== null && best.t <= exit) || exit > t1) break;
    if (nextC < nextR) {
      c += stepC;
      nextC += deltaC;
    } else {
      r += stepR;
      nextR += deltaR;
    }
    if (c < 0 || c >= cols || r < 0 || r >= rows) break;
  }
  return best?.id ?? null;
}
