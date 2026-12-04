import {
  HISTORY_STATES,
  type ObjectLane,
  type RunHistory,
  type SystemLane,
} from "@torvel/contracts";
import type { TimeWindow } from "./time-window.ts";

/**
 * Level of detail for the run timeline: every lane is reduced to one value per pixel column of
 * the window before anything is drawn, so drawing costs O(width) per lane however many segments
 * the history holds (Perfetto's per-pixel summaries). One pass over the visible segments gives
 * each lane's dominant state per column and the run-wide aggregates (utilization, the
 * off-shift and down bands, WIP and throughput); segments outside the window are skipped by
 * binary search.
 */

/** A column with no recorded time (before the run's first change, or after now). */
export const NO_STATE = 255;
const STATES = HISTORY_STATES.length;
const BUSY = HISTORY_STATES.indexOf("busy");
const DOWN = HISTORY_STATES.indexOf("down");
const OFF_SHIFT = HISTORY_STATES.indexOf("offShift");

export interface Raster {
  readonly width: number;
  /** Dominant state code per column, per block id; NO_STATE where nothing was recorded. */
  readonly states: ReadonlyMap<string, Uint8Array>;
  /** Mean busy share of the processors per column (NaN: no data). */
  readonly utilization: Float32Array;
  /** Share of processors off shift / down per column (NaN: no data). */
  readonly offShift: Float32Array;
  readonly down: Float32Array;
  /** Time-weighted mean WIP per column (NaN: no data). */
  readonly wip: Float32Array;
  /** Completions per hour, smoothed over THROUGHPUT_WINDOW_PX columns (NaN: no data). */
  readonly throughputPerHour: Float32Array;
}

/** Throughput is a count per column; at one column per few seconds it is mostly zeros. */
export const THROUGHPUT_WINDOW_PX = 24;

/** Index of the first `ts` entry at or after `t`. */
export function firstAtOrAfter(ts: readonly number[], t: number): number {
  let lo = 0;
  let hi = ts.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((ts[mid] as number) < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** The segment holding `t` (the last one starting at or before it); 0 before the first. */
function segmentAt(ts: readonly number[], t: number): number {
  const i = firstAtOrAfter(ts, t);
  return ts[i] === t ? i : Math.max(0, i - 1);
}

/** Scratch buffers reused across frames, so a redraw allocates nothing once warmed up. */
export class RasterScratch {
  private acc = new Float32Array(0);
  private cols = new Float32Array(0);
  /** Per-column per-state ms for one lane, zeroed. */
  lane(width: number): Float32Array {
    const n = width * STATES;
    if (this.acc.length < n) this.acc = new Float32Array(n);
    const a = this.acc.subarray(0, n);
    a.fill(0);
    return a;
  }
  /** `count` zeroed column arrays. */
  columns(width: number, count: number): Float32Array[] {
    const n = width * count;
    if (this.cols.length < n) this.cols = new Float32Array(n);
    this.cols.fill(0, 0, n);
    return Array.from({ length: count }, (_, i) => this.cols.subarray(i * width, (i + 1) * width));
  }
}

/** Adds `amount` per px of overlap of [x0, x1) to columns of `into` (stride `stride`, slot `k`). */
function spreadPx(
  into: Float32Array,
  width: number,
  x0: number,
  x1: number,
  perPx: number,
  stride = 1,
  k = 0,
): void {
  const p0 = Math.max(0, Math.floor(x0));
  const p1 = Math.min(width - 1, Math.ceil(x1) - 1);
  for (let p = p0; p <= p1; p++) {
    const overlap = Math.min(x1, p + 1) - Math.max(x0, p);
    if (overlap > 0) into[p * stride + k] = (into[p * stride + k] ?? 0) + overlap * perPx;
  }
}

/**
 * Time per state per column of one lane, in px of overlap (1 = the whole column). A merged
 * segment spreads each state's exact total evenly over its span.
 */
function laneAcc(
  lane: ObjectLane,
  endMs: number,
  w: TimeWindow,
  width: number,
  acc: Float32Array,
): void {
  const ts = lane.t;
  if (ts.length === 0) return;
  const k = width / (w.toMs - w.fromMs);
  const merged = lane.merged.length > 0 ? new Map(lane.merged.map((m) => [m.i, m])) : null;
  for (let i = segmentAt(ts, w.fromMs); i < ts.length; i++) {
    const segStart = ts[i] as number;
    if (segStart >= w.toMs) break;
    const segEnd = ts[i + 1] ?? endMs;
    const from = Math.max(segStart, w.fromMs);
    const to = Math.min(segEnd, w.toMs);
    if (to <= from) continue;
    const x0 = (from - w.fromMs) * k;
    const x1 = (to - w.fromMs) * k;
    const m = merged?.get(i);
    if (m) {
      const len = segEnd - segStart;
      for (let s = 0; s < STATES; s++) {
        const share = len > 0 ? (m.stateMs[s] ?? 0) / len : 0;
        if (share > 0) spreadPx(acc, width, x0, x1, share, STATES, s);
      }
    } else spreadPx(acc, width, x0, x1, 1, STATES, lane.state[i] ?? 0);
  }
}

/** System WIP area and completions per column. */
function systemAcc(
  sys: SystemLane,
  endMs: number,
  w: TimeWindow,
  width: number,
  wipArea: Float32Array,
  covered: Float32Array,
  completed: Float32Array,
): void {
  const ts = sys.t;
  if (ts.length === 0) return;
  const k = width / (w.toMs - w.fromMs);
  const merged = sys.merged.length > 0 ? new Map(sys.merged.map((m) => [m.i, m])) : null;
  for (let i = segmentAt(ts, w.fromMs); i < ts.length; i++) {
    const segStart = ts[i] as number;
    if (segStart >= w.toMs) break;
    const segEnd = ts[i + 1] ?? endMs;
    const from = Math.max(segStart, w.fromMs);
    const to = Math.min(segEnd, w.toMs);
    if (to <= from) continue;
    const x0 = (from - w.fromMs) * k;
    const x1 = (to - w.fromMs) * k;
    spreadPx(wipArea, width, x0, x1, merged?.get(i)?.wipMean ?? sys.wip[i] ?? 0);
    spreadPx(covered, width, x0, x1, 1);
    // Completions are instants inside the segment; spread them over it (exact when it is short).
    const done = sys.completed[i] ?? 0;
    if (done > 0) {
      const sx0 = (segStart - w.fromMs) * k;
      const sx1 = (segEnd - w.fromMs) * k;
      const perPx = done / Math.max(1e-9, sx1 - sx0);
      spreadPx(completed, width, Math.max(0, sx0), Math.min(width, sx1), perPx);
    }
  }
}

/** Rasterizes a whole history into `width` columns of `w`. */
export function rasterize(
  h: Readonly<RunHistory>,
  w: TimeWindow,
  width: number,
  scratch: RasterScratch,
): Raster {
  const n = Math.max(1, Math.floor(width));
  const endMs = h.nowMs;
  const states = new Map<string, Uint8Array>();
  const [busy, off, down, machines, wipArea, covered, completed] = scratch.columns(n, 7) as [
    Float32Array,
    Float32Array,
    Float32Array,
    Float32Array,
    Float32Array,
    Float32Array,
    Float32Array,
  ];
  for (const [id, lane] of Object.entries(h.objects)) {
    const acc = scratch.lane(n);
    laneAcc(lane, endMs, w, n, acc);
    const out = new Uint8Array(n);
    const machine = lane.kind === "processor";
    for (let p = 0; p < n; p++) {
      let best = NO_STATE;
      let bestPx = 0;
      let total = 0;
      for (let s = 0; s < STATES; s++) {
        const v = acc[p * STATES + s] as number;
        total += v;
        if (v > bestPx) {
          bestPx = v;
          best = s;
        }
      }
      out[p] = best;
      if (machine && total > 0) {
        busy[p] = (busy[p] as number) + (acc[p * STATES + BUSY] as number) / total;
        off[p] = (off[p] as number) + (acc[p * STATES + OFF_SHIFT] as number) / total;
        down[p] = (down[p] as number) + (acc[p * STATES + DOWN] as number) / total;
        machines[p] = (machines[p] as number) + 1;
      }
    }
    states.set(id, out);
  }
  systemAcc(h.system, endMs, w, n, wipArea, covered, completed);

  const share = (into: Float32Array) =>
    Float32Array.from(into, (v, p) => {
      const m = machines[p] as number;
      return m > 0 ? v / m : Number.NaN;
    });
  const msPerPx = (w.toMs - w.fromMs) / n;
  const throughputPerHour = new Float32Array(n);
  let sum = 0;
  let span = 0;
  for (let p = 0; p < n; p++) {
    sum += completed[p] as number;
    span += covered[p] as number;
    if (p >= THROUGHPUT_WINDOW_PX) {
      sum -= completed[p - THROUGHPUT_WINDOW_PX] as number;
      span -= covered[p - THROUGHPUT_WINDOW_PX] as number;
    }
    throughputPerHour[p] =
      (covered[p] as number) > 0 && span > 0 ? (sum / (span * msPerPx)) * 3_600_000 : Number.NaN;
  }
  return {
    width: n,
    states,
    utilization: share(busy),
    offShift: share(off),
    down: share(down),
    wip: Float32Array.from(wipArea, (a, p) => {
      const c = covered[p] as number;
      return c > 0 ? a / c : Number.NaN;
    }),
    throughputPerHour,
  };
}

/** One run of equal columns, for drawing a lane as few rectangles. */
export interface Run {
  readonly x: number;
  readonly width: number;
  readonly state: number;
}

/** Run-length encodes a lane's columns, skipping NO_STATE. */
export function runsOf(columns: Uint8Array): Run[] {
  const runs: Run[] = [];
  let start = 0;
  for (let p = 1; p <= columns.length; p++) {
    const s = columns[start] as number;
    if (p < columns.length && columns[p] === s) continue;
    if (s !== NO_STATE) runs.push({ x: start, width: p - start, state: s });
    start = p;
  }
  return runs;
}
