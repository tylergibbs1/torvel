import type { Footprint, XY } from "../../data/types.ts";
import { MIN_FOOTPRINT_SIDE } from "../../state/document-ops.ts";
import { ADORNMENT } from "../canvas/screen-space.ts";
import { type SnapStep, snapValue } from "../canvas/snapping.ts";

/**
 * Resize and rotation handles for one footprint on the plan. Geometry is in floor metres in
 * the footprint's own frame (x along `w`, y along `d`), turned by `rotation` degrees clockwise
 * on the plan, the way the plan and the 3D scene draw it.
 */
export type Corner = "nw" | "ne" | "se" | "sw";
export type Side = "n" | "e" | "s" | "w";
export type ResizeHandle = Corner | Side;

/** Which way each handle pulls, in the footprint's frame. */
const PULL: Readonly<Record<ResizeHandle, XY>> = {
  nw: { x: -1, y: -1 },
  ne: { x: 1, y: -1 },
  se: { x: 1, y: 1 },
  sw: { x: -1, y: 1 },
  n: { x: 0, y: -1 },
  e: { x: 1, y: 0 },
  s: { x: 0, y: 1 },
  w: { x: -1, y: 0 },
};

const rad = (deg: number) => (deg * Math.PI) / 180;

/** Footprint frame → floor. */
function toFloor(fp: Footprint, local: XY): XY {
  const a = rad(fp.rotation);
  return {
    x: fp.x + local.x * Math.cos(a) - local.y * Math.sin(a),
    y: fp.y + local.x * Math.sin(a) + local.y * Math.cos(a),
  };
}

/** Floor → footprint frame. */
function toLocal(fp: Footprint, p: XY): XY {
  const a = rad(-fp.rotation);
  const dx = p.x - fp.x;
  const dy = p.y - fp.y;
  return { x: dx * Math.cos(a) - dy * Math.sin(a), y: dx * Math.sin(a) + dy * Math.cos(a) };
}

/** Where a handle sits on the floor. */
export function cornerAt(fp: Footprint, h: ResizeHandle): XY {
  const s = PULL[h];
  return toFloor(fp, { x: (s.x * fp.w) / 2, y: (s.y * fp.d) / 2 });
}

/** Where the rotation knob sits on the floor: `ADORNMENT.rotateGap` screen px above the top edge. */
export function knobAt(fp: Footprint, pxPerMetre: number): XY {
  return toFloor(fp, { x: 0, y: -fp.d / 2 - ADORNMENT.rotateGap / pxPerMetre });
}

/** Corners always; side handles only on sides at least `ADORNMENT.sideHandleMin` px long on screen. */
export function handlesFor(fp: Footprint, pxPerMetre: number): ResizeHandle[] {
  const long = (m: number) => m * pxPerMetre >= ADORNMENT.sideHandleMin;
  return [
    "nw",
    "ne",
    "se",
    "sw",
    ...(long(fp.w) ? (["n", "s"] as const) : []),
    ...(long(fp.d) ? (["e", "w"] as const) : []),
  ];
}

/**
 * The footprint after dragging handle `h` to floor point `p`: the opposite corner or side stays
 * put, sizes snap to the grid step (unless bypassed) and never drop below the minimum side.
 */
export function resizeFootprint(
  fp: Footprint,
  h: ResizeHandle,
  p: XY,
  snap: { readonly step: SnapStep; readonly bypass: boolean },
): Footprint {
  const s = PULL[h];
  const local = toLocal(fp, p);
  const size = (pull: number, anchor: number, at: number, current: number) => {
    if (pull === 0) return current;
    const raw = pull * (at - anchor);
    return Math.max(MIN_FOOTPRINT_SIDE, snap.bypass ? raw : snapValue(raw, snap.step));
  };
  const anchor = { x: (-s.x * fp.w) / 2, y: (-s.y * fp.d) / 2 };
  const w = size(s.x, anchor.x, local.x, fp.w);
  const d = size(s.y, anchor.y, local.y, fp.d);
  const centre = toFloor(fp, {
    x: s.x === 0 ? 0 : anchor.x + (s.x * w) / 2,
    y: s.y === 0 ? 0 : anchor.y + (s.y * d) / 2,
  });
  return { ...fp, w, d, x: centre.x, y: centre.y };
}

/**
 * The footprint turned so its top edge faces floor point `p`. Snaps to quarter turns, the
 * only turns AnyLogic-style plans use; `free` (Shift) turns to the whole degree.
 */
export function rotateFootprint(fp: Footprint, p: XY, free: boolean): Footprint {
  const deg = (Math.atan2(p.y - fp.y, p.x - fp.x) * 180) / Math.PI + 90;
  const step = free ? 1 : 90;
  const rotation = (((Math.round(deg / step) * step) % 360) + 360) % 360;
  return { ...fp, rotation };
}
