import type { XY } from "../../data/types.ts";

/** An axis-aligned box by its top-left corner, in one canvas's units. */
export interface Box {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * A guide line. `axis: "x"` is a vertical line at x = `at` running from y = `from` to `to`;
 * `axis: "y"` is a horizontal line at y = `at` from x = `from` to `to`. `points` are the
 * matched edge and centre points on it, drawn as small crosses.
 */
export interface Guide {
  readonly axis: "x" | "y";
  readonly at: number;
  readonly from: number;
  readonly to: number;
  readonly points: readonly XY[];
}

/** A snap held on one axis: which of the moving box's lines (start, centre, end) sits on `to`. */
export interface AxisLock {
  readonly line: 0 | 1 | 2;
  readonly to: number;
}

/** The snap held on each axis from the previous drag frame. */
export interface AlignLock {
  readonly x: AxisLock | null;
  readonly y: AxisLock | null;
}

export const NO_LOCK: AlignLock = { x: null, y: null };

/**
 * A held snap lets go only past this multiple of the acquire distance, so a line the pointer
 * hovers near does not flicker on and off (Pascal editor's 16 px acquire, 24 px release).
 */
const SNAP_RELEASE = 1.5;

export interface AlignResult {
  /** Add this to the moving box (and everything moving with it). */
  readonly offset: XY;
  readonly guides: readonly Guide[];
  /** Pass back on the next frame of the same drag. */
  readonly lock: AlignLock;
}

const NONE: AlignResult = { offset: { x: 0, y: 0 }, guides: [], lock: NO_LOCK };
const EPS = 1e-6;

/** Start edge, centre and end edge of a box along one axis. */
const lines = (b: Box, axis: "x" | "y"): readonly [number, number, number] =>
  axis === "x" ? [b.x, b.x + b.w / 2, b.x + b.w] : [b.y, b.y + b.h / 2, b.y + b.h];

/** The smallest move along `axis` that lines an edge or centre up with another box's, if any. */
function bestSnap(
  moving: Box,
  others: readonly Box[],
  axis: "x" | "y",
  threshold: number,
): AxisLock | null {
  let best: { d: number; lock: AxisLock } | null = null;
  const own = lines(moving, axis);
  for (const line of [0, 1, 2] as const)
    for (const o of others)
      for (const l of lines(o, axis)) {
        const d = l - own[line];
        if (Math.abs(d) <= threshold && (best === null || Math.abs(d) < Math.abs(best.d)))
          best = { d, lock: { line, to: l } };
      }
  return best?.lock ?? null;
}

/** The held snap if the moving line is still within the release distance, else a fresh one. */
function snapAlong(
  moving: Box,
  others: readonly Box[],
  axis: "x" | "y",
  threshold: number,
  held: AxisLock | null,
): AxisLock | null {
  if (held && Math.abs(held.to - lines(moving, axis)[held.line]) <= threshold * SNAP_RELEASE)
    return held;
  return bestSnap(moving, others, axis, threshold);
}

/**
 * One guide per axis, kept calm: the centre line when it matched (else the first matched edge),
 * drawn only to the nearest box it matched, with crosses at the two boxes' ends on it.
 */
function guideAlong(moved: Box, others: readonly Box[], axis: "x" | "y"): Guide | null {
  const cross = axis === "x" ? "y" : "x";
  const span = (b: Box) => (cross === "y" ? [b.y, b.y + b.h] : [b.x, b.x + b.w]);
  const [start, centre, end] = lines(moved, axis);
  const mid = (b: Box) => (cross === "y" ? b.y + b.h / 2 : b.x + b.w / 2);
  for (const at of [centre, start, end]) {
    const matched = others.filter((o) => lines(o, axis).some((l) => Math.abs(l - at) < EPS));
    const nearest = matched.reduce<Box | null>(
      (best, o) =>
        best === null || Math.abs(mid(o) - mid(moved)) < Math.abs(mid(best) - mid(moved))
          ? o
          : best,
      null,
    );
    if (!nearest) continue;
    const ends = [...span(moved), ...span(nearest)];
    const point = (c: number): XY => (axis === "x" ? { x: at, y: c } : { x: c, y: at });
    return {
      axis,
      at,
      from: Math.min(...ends),
      to: Math.max(...ends),
      points: [...new Set(ends)].map(point),
    };
  }
  return null;
}

/**
 * Snaps a moving box so one of its edges or its centre lines up with another box's, on each
 * axis independently, when within `threshold` (canvas units; pass 8 screen px through
 * `toCanvas`). A snap `held` from the previous frame stays until the box is `SNAP_RELEASE` times
 * the threshold away. Returns the offset to apply, the guides to draw and the lock to pass back.
 */
export function alignGuides(
  moving: Box,
  others: readonly Box[],
  threshold: number,
  held: AlignLock = NO_LOCK,
): AlignResult {
  if (others.length === 0) return NONE;
  const x = snapAlong(moving, others, "x", threshold, held.x);
  const y = snapAlong(moving, others, "y", threshold, held.y);
  if (x === null && y === null) return NONE;
  const offset = {
    x: x ? x.to - lines(moving, "x")[x.line] : 0,
    y: y ? y.to - lines(moving, "y")[y.line] : 0,
  };
  const moved = { ...moving, x: moving.x + offset.x, y: moving.y + offset.y };
  return {
    offset,
    guides: [x && guideAlong(moved, others, "x"), y && guideAlong(moved, others, "y")].filter(
      (g): g is Guide => g !== null,
    ),
    lock: { x, y },
  };
}

/** One box around several, or null for none. */
export function boundsOf(boxes: readonly Box[]): Box | null {
  if (boxes.length === 0) return null;
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  const r = Math.max(...boxes.map((b) => b.x + b.w));
  const bottom = Math.max(...boxes.map((b) => b.y + b.h));
  return { x, y, w: r - x, h: bottom - y };
}
