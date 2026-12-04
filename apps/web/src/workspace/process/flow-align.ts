import type { XY } from "../../data/types.ts";
import { type AlignResult, alignGuides, type Box, boundsOf } from "../canvas/align-guides.ts";
import { NODE_H, NODE_W } from "./geometry.ts";

const card = (p: XY): Box => ({ x: p.x, y: p.y, w: NODE_W, h: NODE_H });

/**
 * Lines the dragged cards up with the others: the dragged group (as one box) snaps its edges
 * or centre to any other card's within `threshold` canvas px, and every dragged card moves by
 * the same offset so the group keeps its shape.
 */
export function alignFlowMove(
  diagram: Readonly<Record<string, XY>>,
  moves: Readonly<Record<string, XY>>,
  threshold: number,
): { moves: Record<string, XY>; guides: AlignResult["guides"] } {
  const moving = boundsOf(Object.values(moves).map(card));
  if (!moving) return { moves: { ...moves }, guides: [] };
  const others = Object.entries(diagram)
    .filter(([id]) => !(id in moves))
    .map(([, p]) => card(p));
  const { offset, guides } = alignGuides(moving, others, threshold);
  const out: Record<string, XY> = {};
  for (const [id, p] of Object.entries(moves)) out[id] = { x: p.x + offset.x, y: p.y + offset.y };
  return { moves: out, guides };
}
