import type { TimeWindow } from "./time-window.ts";

/**
 * Time-axis ticks in model-time units. Steps are the ones a person reads a clock in (seconds,
 * minutes, quarter hours, hours, shifts, days), never 7.3 min; the major step is the smallest
 * that keeps labels at least MIN_LABEL_PX apart, and each step has its own subdivision.
 * Follows Perfetto's tick patterns (gridline_helper.ts), written for ms of model time.
 */

const S = 1000;
const MIN = 60 * S;
const H = 60 * MIN;
const D = 24 * H;

/** [major step ms, minor ticks per major step]. */
const STEPS: readonly (readonly [number, number])[] = [
  [S, 5],
  [2 * S, 2],
  [5 * S, 5],
  [10 * S, 5],
  [15 * S, 3],
  [30 * S, 6],
  [MIN, 6],
  [2 * MIN, 2],
  [5 * MIN, 5],
  [10 * MIN, 5],
  [15 * MIN, 3],
  [30 * MIN, 6],
  [H, 4],
  [2 * H, 2],
  [3 * H, 3],
  [6 * H, 6],
  [12 * H, 4],
  [D, 4],
  [2 * D, 2],
  [7 * D, 7],
  [14 * D, 2],
  [30 * D, 3],
];

/** Labels need room for "00:00:00" in 11 px mono plus a gap. */
export const MIN_LABEL_PX = 72;

export interface AxisTick {
  readonly ms: number;
  readonly label: string;
}

export interface Axis {
  readonly stepMs: number;
  readonly major: readonly AxisTick[];
  readonly minor: readonly number[];
}

/** The major step for a window `widthPx` wide. */
export function majorStep(w: TimeWindow, widthPx: number): readonly [number, number] {
  const msPerPx = (w.toMs - w.fromMs) / Math.max(1, widthPx);
  const min = msPerPx * MIN_LABEL_PX;
  return STEPS.find(([step]) => step >= min) ?? (STEPS[STEPS.length - 1] as [number, number]);
}

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * A tick label in the sim clock's format ("02:30", "00:04:15", "1d 06:00"), with seconds only
 * when the step needs them, so the axis reads like the model-time readout beside it.
 */
export function tickLabel(ms: number, stepMs: number): string {
  const total = Math.round(ms / S);
  const d = Math.floor(total / 86_400);
  const h = Math.floor((total % 86_400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const clock = stepMs < MIN ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(h)}:${pad(m)}`;
  return d > 0 ? `${d}d ${clock}` : clock;
}

/** Major ticks (labelled) and minor ticks inside `w`. */
export function axisTicks(w: TimeWindow, widthPx: number): Axis {
  const [stepMs, parts] = majorStep(w, widthPx);
  const minorMs = stepMs / parts;
  const major: AxisTick[] = [];
  const minor: number[] = [];
  const first = Math.ceil(w.fromMs / minorMs);
  const last = Math.floor(w.toMs / minorMs);
  for (let i = first; i <= last; i++) {
    const ms = i * minorMs;
    if (i % parts === 0) major.push({ ms, label: tickLabel(ms, stepMs) });
    else minor.push(ms);
  }
  return { stepMs, major, minor };
}
