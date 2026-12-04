import type { Movement } from "@torvel/contracts";
import { type MovementRef, network, pointAlong, space } from "./edit.ts";

type Pt = readonly [number, number];

/** Distance from p to segment ab, metres. */
function segmentDistance(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const f =
    len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
  return Math.hypot(p[0] - (a[0] + dx * f), p[1] - (a[1] + dy * f));
}

function polylineDistance(p: Pt, points: readonly Pt[]): number {
  let best = Number.POSITIVE_INFINITY;
  for (let i = 1; i < points.length; i++)
    best = Math.min(best, segmentDistance(p, points[i - 1] as Pt, points[i] as Pt));
  return best;
}

/** Even-odd test: p inside the closed polygon. */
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

/** The road whose pavement is under p (within `slop` metres), or null. */
export function roadAt(m: Movement, p: Pt, slop: number): string | null {
  let best: { id: string; d: number } | null = null;
  for (const r of network(m).roads) {
    const d = polylineDistance(p, r.points) - (r.lanes * r.laneWidth) / 2;
    if (d <= slop && (!best || d < best.d)) best = { id: r.id, d };
  }
  return best?.id ?? null;
}

/**
 * What is drawn at p, topmost first: point marks (signal heads, counters, stops, detectors),
 * then walls, roads, walker sources and areas. `slop` is the pick tolerance in metres.
 */
export function hitMovement(m: Movement, p: Pt, slop: number): MovementRef | null {
  const s = space(m);
  const n = network(m);
  for (const r of n.roads)
    if (r.end.kind === "signal") {
      const q = r.points[r.points.length - 1] as Pt;
      if (Math.hypot(p[0] - q[0], p[1] - q[1]) <= slop * 1.5)
        return { kind: "signal", id: r.end.signal };
    }
  for (const c of s.counters)
    if (segmentDistance(p, c.from, c.to) <= slop) return { kind: "counter", id: c.id };
  for (const at of [
    ...n.stops.map((x) => ({ ...x, kind: "stop" as const })),
    ...n.detectors.map((x) => ({ ...x, kind: "detector" as const })),
  ]) {
    const road = n.roads.find((r) => r.id === at.road);
    if (!road) continue;
    const q = pointAlong(road.points, at.at);
    if (Math.hypot(p[0] - q[0], p[1] - q[1]) <= slop * 1.5) return { kind: at.kind, id: at.id };
  }
  for (let i = s.walls.length - 1; i >= 0; i--)
    if (polylineDistance(p, s.walls[i] ?? []) <= slop) return { kind: "wall", index: i };
  const road = roadAt(m, p, 0);
  if (road) return { kind: "road", id: road };
  for (const x of s.sources) if (inside(p, x.polygon)) return { kind: "walkers", id: x.id };
  for (const a of [...s.areas].reverse())
    if (inside(p, a.polygon)) return { kind: "area", id: a.id };
  return null;
}
