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

export interface AlignResult {
  /** Add this to the moving box (and everything moving with it). */
  readonly offset: XY;
  readonly guides: readonly Guide[];
}

const NONE: AlignResult = { offset: { x: 0, y: 0 }, guides: [] };
const EPS = 1e-6;

/** Start edge, centre and end edge of a box along one axis. */
const lines = (b: Box, axis: "x" | "y"): readonly number[] =>
  axis === "x" ? [b.x, b.x + b.w / 2, b.x + b.w] : [b.y, b.y + b.h / 2, b.y + b.h];

/** The smallest move along `axis` that lines an edge or centre up with another box's, if any. */
function bestDelta(moving: Box, others: readonly Box[], axis: "x" | "y", threshold: number) {
  let best: number | null = null;
  for (const m of lines(moving, axis))
    for (const o of others)
      for (const l of lines(o, axis)) {
        const d = l - m;
        if (Math.abs(d) <= threshold && (best === null || Math.abs(d) < Math.abs(best))) best = d;
      }
  return best;
}

/**
 * One guide per axis, kept calm: the centre line when it matched (else the first matched edge),
 * drawn only to the nearest box it matched, with crosses at the two boxes' ends on it.
 */
function guideAlong(moved: Box, others: readonly Box[], axis: "x" | "y"): Guide | null {
  const cross = axis === "x" ? "y" : "x";
  const span = (b: Box) => (cross === "y" ? [b.y, b.y + b.h] : [b.x, b.x + b.w]);
  const [start, centre, end] = lines(moved, axis) as [number, number, number];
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
 * `toCanvas`). Returns the offset to apply and the guides to draw for the snapped position.
 */
export function alignGuides(moving: Box, others: readonly Box[], threshold: number): AlignResult {
  if (others.length === 0) return NONE;
  const dx = bestDelta(moving, others, "x", threshold);
  const dy = bestDelta(moving, others, "y", threshold);
  if (dx === null && dy === null) return NONE;
  const offset = { x: dx ?? 0, y: dy ?? 0 };
  const moved = { ...moving, x: moving.x + offset.x, y: moving.y + offset.y };
  return {
    offset,
    guides: [
      dx === null ? null : guideAlong(moved, others, "x"),
      dy === null ? null : guideAlong(moved, others, "y"),
    ].filter((g): g is Guide => g !== null),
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
