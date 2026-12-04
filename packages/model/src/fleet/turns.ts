import type { Route, RoutePoint } from "../space/index.ts";

// What a vehicle sent somewhere else mid-drive needs to know about its routes: how far two
// routes from the same place run together, and whether a route may be driven backwards.

const same = (a: RoutePoint | undefined, b: RoutePoint | undefined) =>
  a !== undefined && b !== undefined && a.level === b.level && a.x === b.x && a.y === b.y;

/** Unit heading of the piece leaving point `i`, or null at the end. */
function heading(r: Route, i: number): { x: number; y: number } | null {
  const a = r.points[i];
  const b = r.points[i + 1];
  const m = r.pieces[i]?.metres ?? 0;
  if (a === undefined || b === undefined || m === 0 || a.level !== b.level) return null;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const run = Math.sqrt(dx * dx + dy * dy);
  return run === 0 ? null : { x: dx / run, y: dy / run };
}

/**
 * Metres two routes from the same place run together from the start: through every corner they
 * share, then along the first pieces where they part if those head the same way.
 */
export function sharedMetres(r: Route, s: Route): number {
  let metres = 0;
  let i = 0;
  if (!same(r.points[0], s.points[0])) return 0;
  while (same(r.points[i + 1], s.points[i + 1]) && i < r.pieces.length) {
    metres += r.pieces[i]?.metres ?? 0;
    i++;
  }
  const hr = heading(r, i);
  const hs = heading(s, i);
  const EPS = 1e-9;
  if (hr && hs && Math.abs(hr.x - hs.x) < EPS && Math.abs(hr.y - hs.y) < EPS)
    metres += Math.min(r.pieces[i]?.metres ?? 0, s.pieces[i]?.metres ?? 0);
  return metres;
}

/** Whether the route back is this route reversed, so driving it backwards is allowed. */
export function sameWayBack(r: Route, back: Route | undefined): boolean {
  if (back === undefined || back.points.length !== r.points.length) return false;
  const n = r.points.length;
  return r.points.every((p, i) => same(p, back.points[n - 1 - i]));
}
