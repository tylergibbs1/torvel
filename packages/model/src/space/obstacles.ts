import type { Point } from "@torvel/contracts";
import { inPolygon, intersects } from "./geometry.ts";
import { gap } from "./graph.ts";

/**
 * Slack for "on the outline" in metres. A walk may run along an obstacle's outline and turn at
 * its corners; only a piece more than this far inside counts as entering it.
 */
const ON_OUTLINE_M = 1e-7;
/** A mitred corner longer than this many clearances is cut square (bevelled) instead. */
const MITRE_LIMIT = 4;

/**
 * Something a free-space walk keeps clear of: its outline grown by the walker's clearance, and
 * its core (the wall's centre line or the area's own outline), which still holds for a walk
 * that starts or ends inside the grown outline, such as at a machine set against a wall.
 */
export interface Obstacle {
  readonly outline: readonly Point[];
  readonly core: (p: Point, q: Point) => boolean;
  readonly min: Point;
  readonly max: Point;
}

function obstacle(outline: Point[], core: Obstacle["core"]): Obstacle {
  const xs = outline.map((p) => p.x);
  const ys = outline.map((p) => p.y);
  return {
    outline,
    core,
    min: { x: Math.min(...xs), y: Math.min(...ys) },
    max: { x: Math.max(...xs), y: Math.max(...ys) },
  };
}

/**
 * One straight wall piece grown by `reach` (half its thickness plus the clearance) on every
 * side: a rectangle aligned with the piece, `reach` beyond each end.
 */
export function wallPiece(p: Point, q: Point, reach: number): Obstacle {
  const length = gap(p, q);
  const ux = length === 0 ? 1 : (q.x - p.x) / length;
  const uy = length === 0 ? 0 : (q.y - p.y) / length;
  const along = { x: ux * reach, y: uy * reach };
  const side = { x: -uy * reach, y: ux * reach };
  const a = { x: p.x - along.x, y: p.y - along.y };
  const b = { x: q.x + along.x, y: q.y + along.y };
  return obstacle(
    [
      { x: a.x - side.x, y: a.y - side.y },
      { x: b.x - side.x, y: b.y - side.y },
      { x: b.x + side.x, y: b.y + side.y },
      { x: a.x + side.x, y: a.y + side.y },
    ],
    (c, d) => intersects(c, d, p, q),
  );
}

/** A no-go polygon grown by `reach`, each side moved out square and the corners mitred. */
export function noGoArea(polygon: readonly Point[], reach: number): Obstacle {
  let twiceArea = 0;
  polygon.forEach((a, i) => {
    const b = polygon[(i + 1) % polygon.length] as Point;
    twiceArea += a.x * b.y - b.x * a.y;
  });
  const outwards = twiceArea > 0 ? 1 : -1;
  const normal = (a: Point, b: Point) => {
    const l = gap(a, b);
    return { x: (outwards * (b.y - a.y)) / l, y: (outwards * (a.x - b.x)) / l };
  };
  const outline = polygon.flatMap((v, i) => {
    const before = polygon[(i + polygon.length - 1) % polygon.length] as Point;
    const after = polygon[(i + 1) % polygon.length] as Point;
    const n1 = normal(before, v);
    const n2 = normal(v, after);
    const k = 1 + n1.x * n2.x + n1.y * n2.y;
    if (k * MITRE_LIMIT * MITRE_LIMIT >= 2)
      return [{ x: v.x + (reach * (n1.x + n2.x)) / k, y: v.y + (reach * (n1.y + n2.y)) / k }];
    return [
      { x: v.x + reach * n1.x, y: v.y + reach * n1.y },
      { x: v.x + reach * n2.x, y: v.y + reach * n2.y },
    ];
  });
  return obstacle(outline, (c, d) => entersPolygon(c, d, polygon));
}

const near = (p: Point, o: Obstacle) =>
  p.x >= o.min.x - ON_OUTLINE_M &&
  p.x <= o.max.x + ON_OUTLINE_M &&
  p.y >= o.min.y - ON_OUTLINE_M &&
  p.y <= o.max.y + ON_OUTLINE_M;

/** `p` is inside the obstacle's grown outline and not on it. */
export function within(p: Point, o: Obstacle): boolean {
  return near(p, o) && strictlyInside(p, o.outline);
}

/** The straight piece pq passes through the obstacle, keeping to its core where pq starts or ends inside it. */
export function blocks(o: Obstacle, p: Point, q: Point): boolean {
  if (!boxesMeet(p, q, o)) return false;
  if (within(p, o) || within(q, o)) return o.core(p, q);
  return entersPolygon(p, q, o.outline);
}

const boxesMeet = (p: Point, q: Point, o: Obstacle) =>
  Math.max(p.x, q.x) >= o.min.x &&
  Math.min(p.x, q.x) <= o.max.x &&
  Math.max(p.y, q.y) >= o.min.y &&
  Math.min(p.y, q.y) <= o.max.y;

/** Distance from `p` to the piece ab. */
function toPiece(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  return gap(p, { x: a.x + t * dx, y: a.y + t * dy });
}

function strictlyInside(p: Point, polygon: readonly Point[]): boolean {
  if (!inPolygon(p, polygon)) return false;
  return polygon.every(
    (a, i) => toPiece(p, a, polygon[(i + 1) % polygon.length] as Point) > ON_OUTLINE_M,
  );
}

/**
 * Some part of pq lies strictly inside the polygon. The outline cuts pq into stretches that are
 * each wholly inside or wholly outside, so the middle of each stretch decides it.
 */
function entersPolygon(p: Point, q: Point, polygon: readonly Point[]): boolean {
  const rx = q.x - p.x;
  const ry = q.y - p.y;
  const cuts = [0, 1];
  polygon.forEach((c, i) => {
    const d = polygon[(i + 1) % polygon.length] as Point;
    const sx = d.x - c.x;
    const sy = d.y - c.y;
    const denom = rx * sy - ry * sx;
    const cpx = c.x - p.x;
    const cpy = c.y - p.y;
    if (denom === 0) {
      const r2 = rx * rx + ry * ry;
      if (r2 === 0) return;
      cuts.push((cpx * rx + cpy * ry) / r2, ((d.x - p.x) * rx + (d.y - p.y) * ry) / r2);
      return;
    }
    const t = (cpx * sy - cpy * sx) / denom;
    const s = (cpx * ry - cpy * rx) / denom;
    if (s >= 0 && s <= 1) cuts.push(t);
  });
  const ts = cuts.filter((t) => t >= 0 && t <= 1).sort((a, b) => a - b);
  for (let i = 1; i < ts.length; i++) {
    const from = ts[i - 1] as number;
    const to = ts[i] as number;
    if (to - from < 1e-12) continue;
    const m = (from + to) / 2;
    if (strictlyInside({ x: p.x + m * rx, y: p.y + m * ry }, polygon)) return true;
  }
  return false;
}
