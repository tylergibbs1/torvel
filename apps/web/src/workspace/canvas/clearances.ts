import type { FloorLayout, XY } from "../../data/types.ts";
import { footprintBounds } from "../three/framing.ts";
import { type Box, boundsOf } from "./align-guides.ts";

/** Which way a clearance runs from the box, on screen (the plan's y grows downwards). */
export type Side = "left" | "right" | "up" | "down";

/**
 * The free floor between a box and what it faces on one side: the nearest object whose span
 * overlaps the box's across that side, else the floor edge. `from` is on the box's edge and
 * `end` on the neighbour's (or the floor's), both at the middle of the shared span.
 */
export interface Clearance {
  readonly side: Side;
  readonly gap: number;
  /** The neighbour's id, or null for the floor edge. */
  readonly to: string | null;
  readonly from: XY;
  readonly end: XY;
}

export interface Neighbour {
  readonly id: string;
  readonly box: Box;
}

/** Gaps this small are contact, not clearance (1 mm). */
const CONTACT = 0.001;

const SIDES: readonly Side[] = ["left", "right", "up", "down"];

/** One side's clearance, or null when a neighbour or the floor edge touches the box there. */
function sideClearance(
  box: Box,
  others: readonly Neighbour[],
  floor: { width: number; depth: number },
  side: Side,
): Clearance | null {
  const horizontal = side === "left" || side === "right";
  // Spans across the side: y for left and right, x for up and down.
  const lo = (b: Box) => (horizontal ? b.y : b.x);
  const hi = (b: Box) => (horizontal ? b.y + b.h : b.x + b.w);
  const forward = side === "right" || side === "down";
  const edge = horizontal ? (forward ? box.x + box.w : box.x) : forward ? box.y + box.h : box.y;
  // Distance from the box's edge to a neighbour's facing edge, positive when it is in front.
  const ahead = (b: Box) => {
    const near = horizontal ? (forward ? b.x : b.x + b.w) : forward ? b.y : b.y + b.h;
    return forward ? near - edge : edge - near;
  };
  let best: { n: Neighbour; gap: number } | null = null;
  for (const n of others) {
    if (lo(n.box) >= hi(box) || hi(n.box) <= lo(box)) continue;
    const gap = ahead(n.box);
    if (gap < -CONTACT) continue;
    if (best === null || gap < best.gap) best = { n, gap };
  }
  const wall = horizontal
    ? forward
      ? floor.width - edge
      : edge
    : forward
      ? floor.depth - edge
      : edge;
  const gap = best ? best.gap : wall;
  if (gap < CONTACT) return null;
  const across = best
    ? (Math.max(lo(box), lo(best.n.box)) + Math.min(hi(box), hi(best.n.box))) / 2
    : (lo(box) + hi(box)) / 2;
  const at = (d: number): XY => (horizontal ? { x: d, y: across } : { x: across, y: d });
  return {
    side,
    gap,
    to: best ? best.n.id : null,
    from: at(edge),
    end: at(forward ? edge + gap : edge - gap),
  };
}

/** The clearance on each side of `box` that has any room (see `Clearance`). */
export function clearances(
  box: Box,
  others: readonly Neighbour[],
  floor: { width: number; depth: number },
): Clearance[] {
  return SIDES.flatMap((side) => sideClearance(box, others, floor, side) ?? []);
}

const boxOf = (layout: FloorLayout, id: string): Box | null => {
  const b = footprintBounds(layout.footprints, [id]);
  return b ? { x: b.minX, y: b.minY, w: b.maxX - b.minX, h: b.maxY - b.minY } : null;
};

/**
 * Clearances of the footprints `ids` taken together (one box around them) against every other
 * footprint and the floor edges. Pass the layout with live drag positions applied.
 */
export function footprintClearances(layout: FloorLayout, ids: readonly string[]): Clearance[] {
  const group = boundsOf(ids.flatMap((id) => boxOf(layout, id) ?? []));
  if (!group) return [];
  const moving = new Set(ids);
  const others = Object.keys(layout.footprints).flatMap((id) => {
    const box = moving.has(id) ? null : boxOf(layout, id);
    return box ? [{ id, box }] : [];
  });
  return clearances(group, others, layout);
}
