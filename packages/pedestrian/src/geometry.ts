/** Plane geometry in metres. Only + - * / and Math.sqrt, so results are identical on every runtime. */

export type Point = readonly [number, number];

export interface Segment {
  readonly ax: number;
  readonly ay: number;
  readonly bx: number;
  readonly by: number;
}

/** The segments of polylines (each a list of at least two points). */
export function segmentsOf(lines: readonly (readonly Point[])[]): Segment[] {
  const out: Segment[] = [];
  for (const line of lines) {
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1] as Point;
      const b = line[i] as Point;
      out.push({ ax: a[0], ay: a[1], bx: b[0], by: b[1] });
    }
  }
  return out;
}

/**
 * Squared distance from (px, py) to the segment, and the closest point on it,
 * written into `out` as [qx, qy].
 */
export function closestOnSegment(s: Segment, px: number, py: number, out: Float64Array): number {
  const dx = s.bx - s.ax;
  const dy = s.by - s.ay;
  const len2 = dx * dx + dy * dy;
  let u = len2 > 0 ? ((px - s.ax) * dx + (py - s.ay) * dy) / len2 : 0;
  if (u < 0) u = 0;
  else if (u > 1) u = 1;
  const qx = s.ax + u * dx;
  const qy = s.ay + u * dy;
  out[0] = qx;
  out[1] = qy;
  return (px - qx) * (px - qx) + (py - qy) * (py - qy);
}

/** Even-odd rule; points on an edge may fall either side. */
export function insidePolygon(poly: readonly Point[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i] as Point;
    const [xj, yj] = poly[j] as Point;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export interface Box {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

export function boxOf(points: readonly Point[]): Box {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const [x, y] of points) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return { minX, minY, maxX, maxY };
}

/** Flow counters: 0 if the move p→q does not cross s, else +1 or −1 by direction. */
export function crosses(s: Segment, px: number, py: number, qx: number, qy: number): number {
  const d1 = side(s.ax, s.ay, s.bx, s.by, px, py);
  const d2 = side(s.ax, s.ay, s.bx, s.by, qx, qy);
  if (d1 === 0 || d1 > 0 === d2 > 0) return 0;
  const d3 = side(px, py, qx, qy, s.ax, s.ay);
  const d4 = side(px, py, qx, qy, s.bx, s.by);
  if (d3 > 0 === d4 > 0 && d3 !== 0 && d4 !== 0) return 0;
  // +1 when moving from the left of a→b to its right, -1 the other way.
  return d1 > 0 ? 1 : -1;
}

function side(ax: number, ay: number, bx: number, by: number, px: number, py: number): number {
  return (bx - ax) * (py - ay) - (by - ay) * (px - ax);
}
