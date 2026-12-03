import type { Footprint, XY } from "../../data/types.ts";

/**
 * Grid snapping for placing and moving equipment on the floor, in metres. Tapping Shift cycles
 * the step; holding Alt bypasses snapping for that drag frame.
 */
export const SNAP_STEPS = [0.5, 1, 0.25, 0.1] as const;
export type SnapStep = (typeof SNAP_STEPS)[number];
export const DEFAULT_SNAP: SnapStep = 0.5;

export function nextSnapStep(step: SnapStep): SnapStep {
  const i = SNAP_STEPS.indexOf(step);
  return SNAP_STEPS[(i + 1) % SNAP_STEPS.length] ?? DEFAULT_SNAP;
}

/** Rounds to the step, and to 1 mm so floating-point noise never reaches the document. */
export function snapValue(n: number, step: SnapStep): number {
  return Math.round(Math.round(n / step) * step * 1000) / 1000;
}

export interface SnapInput {
  /** Where the footprint centre would go before snapping. */
  readonly at: XY;
  readonly step: SnapStep;
  /** Alt held: free placement. */
  readonly bypass: boolean;
}

export type SnapResult = { readonly at: XY; readonly snapped: boolean };

export function snapPoint({ at, step, bypass }: SnapInput): SnapResult {
  if (bypass) return { at, snapped: false };
  return { at: { x: snapValue(at.x, step), y: snapValue(at.y, step) }, snapped: true };
}

/** Keeps a footprint of `fp`'s size wholly on a floor of `width × depth`. */
export function clampToFloor(
  at: XY,
  fp: Pick<Footprint, "w" | "d" | "rotation">,
  floor: { width: number; depth: number },
): XY {
  const turned = Math.abs(Math.round(fp.rotation / 90)) % 2 === 1;
  const hw = (turned ? fp.d : fp.w) / 2;
  const hd = (turned ? fp.w : fp.d) / 2;
  return {
    x: Math.max(hw, Math.min(floor.width - hw, at.x)),
    y: Math.max(hd, Math.min(floor.depth - hd, at.y)),
  };
}
