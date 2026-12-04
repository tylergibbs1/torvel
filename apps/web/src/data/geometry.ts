import type {
  Connection,
  EntityPlacement,
  FloorLayout,
  FloorPath,
  Footprint,
  XY,
} from "./types.ts";

/**
 * Half the footprint's extent along the floor's x and y, after its turn. Footprints turn in
 * quarter steps on the plan, so an odd number of quarters swaps width and depth. Everything that
 * keeps a footprint on the floor or measures its bounds reads this one rule.
 */
export function halfExtents(fp: Pick<Footprint, "w" | "d" | "rotation">): XY {
  const turned = Math.abs(Math.round(fp.rotation / 90)) % 2 === 1;
  return { x: (turned ? fp.d : fp.w) / 2, y: (turned ? fp.w : fp.d) / 2 };
}

export function pathPoints(layout: FloorLayout, path: FloorPath): XY[] {
  const a = layout.footprints[path.from];
  const b = layout.footprints[path.to];
  const pts: XY[] = [];
  if (a) pts.push({ x: a.x, y: a.y });
  pts.push(...path.via);
  if (b) pts.push({ x: b.x, y: b.y });
  return pts;
}

export function polylineLength(points: readonly XY[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const p = points[i - 1];
    const q = points[i];
    if (p && q) total += Math.hypot(q.x - p.x, q.y - p.y);
  }
  return total;
}

/** Point at fraction t (0…1) of a polyline's length. */
export function pointAlong(points: readonly XY[], t: number): XY {
  const first = points[0];
  if (!first) return { x: 0, y: 0 };
  const total = polylineLength(points);
  let remaining = Math.max(0, Math.min(1, t)) * total;
  for (let i = 1; i < points.length; i++) {
    const p = points[i - 1];
    const q = points[i];
    if (!p || !q) continue;
    const seg = Math.hypot(q.x - p.x, q.y - p.y);
    if (remaining <= seg && seg > 0) {
      const f = remaining / seg;
      return { x: p.x + (q.x - p.x) * f, y: p.y + (q.y - p.y) * f };
    }
    remaining -= seg;
  }
  const last = points[points.length - 1] ?? first;
  return { x: last.x, y: last.y };
}

/** Floor route for a connection: its bound path, or a straight line between centres. */
export function connectionRoute(layout: FloorLayout, c: Connection): XY[] {
  const bound = c.path ? layout.paths.find((p) => p.id === c.path) : undefined;
  if (bound) {
    const pts = pathPoints(layout, bound);
    // A path may be drawn in the opposite direction of the flow.
    return bound.from === c.from ? pts : [...pts].reverse();
  }
  const a = layout.footprints[c.from];
  const b = layout.footprints[c.to];
  return a && b
    ? [
        { x: a.x, y: a.y },
        { x: b.x, y: b.y },
      ]
    : [];
}

/** Nominal hand-off time for connections without a bound path, seconds. */
export const UNBOUND_TRANSFER_SECONDS = 4;

export function travelSeconds(layout: FloorLayout, c: Connection): number {
  const bound = c.path ? layout.paths.find((p) => p.id === c.path) : undefined;
  if (!bound) return UNBOUND_TRANSFER_SECONDS;
  return polylineLength(pathPoints(layout, bound)) / bound.speed;
}

/** Floor position (metres) for an entity token, shared by the 2D layout and the 3D view. */
export function entityFloorPosition(
  layout: FloorLayout,
  connections: ReadonlyMap<string, Connection>,
  placement: EntityPlacement,
): XY & { onEdge: boolean } {
  if (placement.at === "edge") {
    const c = connections.get(placement.connection);
    return {
      ...(c ? pointAlong(connectionRoute(layout, c), placement.t) : { x: 0, y: 0 }),
      onEdge: true,
    };
  }
  if (placement.at === "path") {
    const path = layout.paths.find((p) => p.id === placement.path);
    return {
      ...(path ? pointAlong(pathPoints(layout, path), placement.t) : { x: 0, y: 0 }),
      onEdge: true,
    };
  }
  const fp = layout.footprints[placement.block];
  if (!fp) return { x: 0, y: 0, onEdge: false };
  const pitch = 0.6;
  const cols = Math.max(1, Math.floor((fp.w - 0.2) / pitch));
  const col = placement.slot % cols;
  const row = Math.floor(placement.slot / cols);
  return {
    x: fp.x - fp.w / 2 + 0.4 + col * pitch,
    y: fp.y + fp.d / 2 - 0.4 - row * pitch,
    onEdge: false,
  };
}
