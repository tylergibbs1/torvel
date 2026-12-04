/**
 * The span of model time the run timeline shows, and the pure moves on it (zoom about a point,
 * pan, follow the playhead). Every move goes through `clampWindow`, so a window is never empty,
 * reversed, narrower than MIN_SPAN_MS or outside the run.
 */

/** Model time, ms since the run started. */
export interface TimeWindow {
  readonly fromMs: number;
  readonly toMs: number;
}

/** The run the window lives in: [0, horizonMs), recorded up to nowMs. */
export interface RunSpan {
  readonly horizonMs: number;
  readonly nowMs: number;
}

/** Narrowest window: one second of model time across the lanes. */
export const MIN_SPAN_MS = 1000;
/** Where Live follow keeps the playhead, as a share of the width from the left. */
export const FOLLOW_AT = 0.9;

const MIN = 60_000;
const HOUR = 60 * MIN;
/** Spans "fit" steps through while a run records, so the scale changes rarely and reads round. */
const FIT_STEPS = [
  MIN,
  2 * MIN,
  5 * MIN,
  10 * MIN,
  15 * MIN,
  30 * MIN,
  HOUR,
  2 * HOUR,
  4 * HOUR,
  8 * HOUR,
  12 * HOUR,
  24 * HOUR,
  48 * HOUR,
  96 * HOUR,
  168 * HOUR,
  336 * HOUR,
  720 * HOUR,
];

/**
 * The whole run as recorded so far, with headroom: the smallest round span holding what is
 * recorded plus a tenth, never past the horizon. A finished run fits exactly.
 */
export function fitWindow(run: RunSpan): TimeWindow {
  const total = Math.max(MIN_SPAN_MS, run.horizonMs);
  const want = Math.max(MIN_SPAN_MS, run.nowMs * 1.1);
  const step = FIT_STEPS.find((s) => s >= want) ?? want;
  return { fromMs: 0, toMs: Math.min(total, step) };
}

/** What the timeline shows: the whole run, or a zoomed window that may follow the playhead. */
export type TimelineView =
  | { readonly kind: "fit" }
  | { readonly kind: "zoomed"; readonly window: TimeWindow; readonly follow: boolean };

export const FIT: TimelineView = { kind: "fit" };

/** The window a view shows in `run`. */
export function windowOf(view: TimelineView, run: RunSpan): TimeWindow {
  return view.kind === "fit" ? fitWindow(run) : clampWindow(view.window, run);
}

/** Keeps the span between MIN_SPAN_MS and the run, then slides it inside [0, horizon]. */
export function clampWindow(w: TimeWindow, run: RunSpan): TimeWindow {
  const total = Math.max(MIN_SPAN_MS, run.horizonMs);
  const span = Math.min(total, Math.max(MIN_SPAN_MS, w.toMs - w.fromMs));
  const from = Math.min(Math.max(0, w.fromMs), total - span);
  return { fromMs: from, toMs: from + span };
}

/** Whether `w` shows everything "fit" would, so the view can go back to fitting the run. */
const coversRun = (w: TimeWindow, run: RunSpan) => w.fromMs <= 0 && w.toMs >= fitWindow(run).toMs;

function zoomed(w: TimeWindow, run: RunSpan, follow: boolean): TimelineView {
  const c = clampWindow(w, run);
  return coversRun(c, run) ? FIT : { kind: "zoomed", window: c, follow };
}

/**
 * Zooms by `factor` (<1 in, >1 out) keeping the time under `anchor` (0–1 across the width) where
 * it is, as Perfetto's zoom-to-cursor does. A user zoom stops following unless the playhead is
 * the anchor (keyboard zoom while following zooms about the playhead).
 */
export function zoomView(
  view: TimelineView,
  run: RunSpan,
  factor: number,
  anchor: number,
  keepFollow = false,
): TimelineView {
  const w = windowOf(view, run);
  const at = w.fromMs + (w.toMs - w.fromMs) * anchor;
  const span = (w.toMs - w.fromMs) * factor;
  const follow = keepFollow && (view.kind === "fit" || view.follow);
  return zoomed({ fromMs: at - span * anchor, toMs: at - span * anchor + span }, run, follow);
}

/** Pans by `deltaMs` (negative: earlier). A pan is the user taking over: Live follow stops. */
export function panView(view: TimelineView, run: RunSpan, deltaMs: number): TimelineView {
  if (view.kind === "fit") return view;
  const w = windowOf(view, run);
  return zoomed({ fromMs: w.fromMs + deltaMs, toMs: w.toMs + deltaMs }, run, false);
}

/**
 * Live follow: once the playhead passes FOLLOW_AT of the width (or leaves the window), the
 * window slides so the playhead sits at FOLLOW_AT. Returns `view` itself when nothing moves.
 */
export function followView(view: TimelineView, run: RunSpan, playheadMs: number): TimelineView {
  if (view.kind === "fit" || !view.follow) return view;
  const w = windowOf(view, run);
  const span = w.toMs - w.fromMs;
  const mark = w.fromMs + span * FOLLOW_AT;
  if (playheadMs <= mark && playheadMs >= w.fromMs) return view;
  const from = playheadMs - span * FOLLOW_AT;
  const next = clampWindow({ fromMs: from, toMs: from + span }, run);
  if (next.fromMs === w.fromMs) return view;
  return { kind: "zoomed", window: next, follow: true };
}

/** Turns Live follow on and brings the playhead into view at once. */
export function startFollowing(view: TimelineView, run: RunSpan, playheadMs: number) {
  if (view.kind === "fit") return view;
  const w = windowOf(view, run);
  const span = w.toMs - w.fromMs;
  const from = playheadMs - span * FOLLOW_AT;
  return zoomed({ fromMs: from, toMs: from + span }, run, true);
}

/** Pixels per ms of `w` drawn `widthPx` wide. */
export const scaleOf = (w: TimeWindow, widthPx: number) => widthPx / (w.toMs - w.fromMs);
export const xAt = (w: TimeWindow, widthPx: number, ms: number) =>
  (ms - w.fromMs) * scaleOf(w, widthPx);
export const msAt = (w: TimeWindow, widthPx: number, x: number) =>
  w.fromMs + x / scaleOf(w, widthPx);
