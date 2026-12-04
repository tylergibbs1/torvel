import type { FloorLayout, Footprint, XY } from "../../data/types.ts";
import { footprintBounds } from "../three/framing.ts";
import { footprintClearances, type Side } from "./clearances.ts";
import { clampToFloor } from "./snapping.ts";

/** An arrow key's direction on the plan (screen up is the floor's −y). */
export type NudgeDirection = Side;

const STEP: Readonly<Record<NudgeDirection, XY>> = {
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
};

/**
 * Where the footprints `ids` go for one arrow press: `step` metres that way, as a group, or less
 * when a facing neighbour comes first, so the selection stops flush against it (adapted from
 * Pascal editor's wall nudge, MIT). A press that starts touching goes on by the full step.
 */
export function nudgedPositions(
  layout: FloorLayout,
  ids: readonly string[],
  direction: NudgeDirection,
  step: number,
): Record<string, XY> {
  const facing = footprintClearances(layout, ids).find((c) => c.side === direction && c.to);
  const distance = facing ? Math.min(step, facing.gap) : step;
  const d = STEP[direction];
  const out: Record<string, XY> = {};
  for (const id of ids) {
    const fp = layout.footprints[id];
    if (fp)
      out[id] = clampToFloor({ x: fp.x + d.x * distance, y: fp.y + d.y * distance }, fp, layout);
  }
  return out;
}

/**
 * The footprints `ids` after a quarter turn, clockwise on screen for `turn` 1: one footprint
 * turns in place, a selection turns rigidly about the centre of its bounds (Pascal editor's
 * group rotate, MIT). Each stays on the floor.
 */
export function rotatedFootprints(
  layout: FloorLayout,
  ids: readonly string[],
  turn: 1 | -1,
): Record<string, Footprint> {
  const b = footprintBounds(layout.footprints, ids);
  if (!b) return {};
  const pivot = { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 };
  const out: Record<string, Footprint> = {};
  for (const id of ids) {
    const fp = layout.footprints[id];
    if (!fp) continue;
    const dx = fp.x - pivot.x;
    const dy = fp.y - pivot.y;
    // With y growing downwards, clockwise takes (dx, dy) to (−dy, dx).
    const at = { x: pivot.x - turn * dy, y: pivot.y + turn * dx };
    const rotation = (((fp.rotation + turn * 90) % 360) + 360) % 360;
    const turned = { ...fp, rotation };
    out[id] = { ...turned, ...clampToFloor(at, turned, layout) };
  }
  return out;
}
