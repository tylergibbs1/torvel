import { type LevelId, type SpaceMarkup, segmentCorners } from "@torvel/contracts";
import { beltPolyline } from "../../../data/belt-geometry.ts";
import { type ObjectId, objectId } from "../../../data/types.ts";
import type { SpaceRef } from "./edit.ts";

type Pt = readonly [number, number];

/** A network segment as Layout draws it on one level. */
export interface DrawnSegment {
  readonly network: string;
  readonly id: string;
  readonly kind: "path" | "lift";
  readonly oneWay: boolean;
  readonly points: readonly Pt[];
}

const onLevel = (level: string | undefined, shown: LevelId | null) => (level ?? null) === shown;

/**
 * The segments with an end on `level`: paths along their corners, lifts as their foot. A path a
 * Move To object owns is left out: Layout and 3D draw it, and edit it, as that object's path.
 */
export function segmentsOn(m: SpaceMarkup, level: LevelId | null): DrawnSegment[] {
  return m.networks.flatMap((n) =>
    n.segments.flatMap((s) => {
      if (s.kind === "path" && s.transportLink !== undefined) return [];
      const corners = segmentCorners(n, s);
      const from = n.nodes.find((x) => x.id === s.from);
      const to = n.nodes.find((x) => x.id === s.to);
      if (!corners || !from || !to) return [];
      if (!onLevel(from.level, level) && !onLevel(to.level, level)) return [];
      return [
        {
          network: n.id,
          id: s.id,
          kind: s.kind,
          oneWay: s.direction === "forward",
          points: corners.map((p): Pt => [p.x, p.y]),
        },
      ];
    }),
  );
}

function segmentDistance(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const f =
    len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
  const ex = p[0] - (a[0] + dx * f);
  const ey = p[1] - (a[1] + dy * f);
  return Math.sqrt(ex * ex + ey * ey);
}

function polylineDistance(p: Pt, points: readonly Pt[]): number {
  if (points.length === 1) return segmentDistance(p, points[0] as Pt, points[0] as Pt);
  let best = Number.POSITIVE_INFINITY;
  for (let i = 1; i < points.length; i++)
    best = Math.min(best, segmentDistance(p, points[i - 1] as Pt, points[i] as Pt));
  return best;
}

function inside(p: Pt, poly: readonly Pt[]): boolean {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i] as Pt;
    const b = poly[j] as Pt;
    if (
      a[1] > p[1] !== b[1] > p[1] &&
      p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]
    )
      hit = !hit;
  }
  return hit;
}

/** Half an aisle's drawn width, metres: a press this close picks it. */
export const AISLE_HALF = 0.6;

/** What is drawn under `p` on `level`: aisles and walls before the areas they cross. */
export function hitSpace(
  m: SpaceMarkup,
  level: LevelId | null,
  p: Pt,
  slop: number,
): SpaceRef | null {
  const seg = segmentsOn(m, level).find((s) => polylineDistance(p, s.points) <= AISLE_HALF + slop);
  if (seg) return { kind: "segment", network: seg.network, id: seg.id };
  const wall = m.walls.find(
    (w) =>
      onLevel(w.level, level) &&
      polylineDistance(
        p,
        w.points.map((q): Pt => [q.x, q.y]),
      ) <=
        w.thickness / 2 + slop,
  );
  if (wall) return { kind: "wall", id: wall.id };
  const area = [...m.areas].reverse().find(
    (a) =>
      onLevel(a.level, level) &&
      inside(
        p,
        a.polygon.map((q): Pt => [q.x, q.y]),
      ),
  );
  return area ? { kind: "area", id: area.id } : null;
}

/** The conveyor whose belt is drawn under `p` on `level`, the last drawn on top. */
export function hitBelt(
  m: SpaceMarkup,
  level: LevelId | null,
  p: Pt,
  slop: number,
): ObjectId | null {
  const belt = [...m.belts].reverse().find(
    (b) =>
      onLevel(b.level, level) &&
      polylineDistance(
        p,
        beltPolyline(b).map((q): Pt => [q.x, q.y]),
      ) <=
        b.width / 2 + slop,
  );
  return belt ? objectId(belt.id) : null;
}
