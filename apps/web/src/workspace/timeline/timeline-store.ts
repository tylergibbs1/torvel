import type { RunHistory } from "@torvel/contracts";
import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import { SPEED_FACTOR } from "../../data/mock/mock-sim.ts";
import { source } from "../../data/source.ts";
import { isSeekableStatus } from "../../data/status-sets.ts";
import type { RunSpeed, RunStatus } from "../../data/types.ts";
import { timings } from "../../lib/timings.ts";
import { latestSample, onDraw } from "../../state/frame-bus.ts";
import { onHistoryCleared, runHistoryView } from "../../state/kpi-history.ts";
import { useRun } from "../../state/run-store.ts";
import { nextPlayhead, type Playhead, type PlayheadEvent, STILL } from "./playhead-machine.ts";
import { firstAtOrAfter } from "./raster.ts";
import { createSeeker } from "./seek.ts";
import {
  FIT,
  followView,
  panView,
  type RunSpan,
  startFollowing,
  type TimelineView,
  windowOf,
  zoomView,
} from "./time-window.ts";

/**
 * The run timeline's own state, shared by the Timeline tab, the strip's mini ruler and the
 * timeline commands: what window is shown, the playhead preview while scrubbing, and reverse
 * play. The playhead itself is the run's model time (the frame bus), so it is the same instant
 * the Process, Layout and 3D canvases draw.
 */
interface TimelineState {
  readonly view: TimelineView;
  /** Where the user is dragging the playhead to; the run follows through coalesced seeks. */
  readonly scrubMs: number | null;
  /** Reverse play (J): the playhead walks back by repeated deterministic seeks. */
  readonly playhead: Playhead;
}

export const timelineStore = createStore<TimelineState>()(() => ({
  view: FIT,
  scrubMs: null,
  playhead: STILL,
}));

export function useTimeline<T>(select: (s: TimelineState) => T): T {
  return useStore(timelineStore, select);
}

/** The run the timeline spans, from the latest frame and history; null with no run. */
export function currentRun(): RunSpan | null {
  const frame = latestSample().frame;
  if (frame === null) return null;
  const recorded = runHistoryView().history?.nowMs ?? 0;
  return {
    horizonMs: Math.max(1, Math.round(frame.horizon * 1000)),
    nowMs: Math.max(recorded, frame.time * 1000),
  };
}

/** The playhead now, ms: the scrub target while dragging, else the run's model time. */
export function playheadMs(): number | null {
  const scrub = timelineStore.getState().scrubMs;
  if (scrub !== null) return scrub;
  const frame = latestSample().frame;
  return frame === null ? null : frame.time * 1000;
}

/** Whether the playhead can move: a run that is running, paused or finished. */
export const canSeek = (status: RunStatus | null): boolean => isSeekableStatus(status);

const seeker = createSeeker({
  seek: (seconds) => source.seekRun(seconds),
  now: () => performance.now(),
  setTimer: (fn, ms) => (ms <= 0 ? requestAnimationFrame(fn) : window.setTimeout(fn, ms)),
});

let scrubTimer = 0;
/** A scrub preview gives way to the run's time once the seek lands (or after this long). */
const SCRUB_SETTLE_MS = 1500;

/** Moves the playhead to `ms` (clamped to the run); the canvases follow once the seek lands. */
export function seekTo(ms: number): void {
  const run = currentRun();
  if (run === null) return;
  const target = Math.min(Math.max(0, ms), run.horizonMs);
  timelineStore.setState({ scrubMs: target });
  timings.startOnce("scrub");
  seeker.request(target);
  window.clearTimeout(scrubTimer);
  scrubTimer = window.setTimeout(() => timelineStore.setState({ scrubMs: null }), SCRUB_SETTLE_MS);
}

/** Called with each frame's time: drops the scrub preview once the run has reached it. */
export function settleScrub(frameMs: number): void {
  const scrub = timelineStore.getState().scrubMs;
  if (scrub === null || seeker.pending !== null) return;
  if (Math.abs(frameMs - scrub) < 1) {
    window.clearTimeout(scrubTimer);
    timelineStore.setState({ scrubMs: null });
  }
}

/**
 * Calls `listener` with the playhead whenever it moves: every drawn run frame (the same tick the
 * canvases draw on) and every scrub step. Returns the unsubscribe.
 */
export function onPlayhead(listener: (ms: number | null) => void): () => void {
  const offDraw = onDraw((sample) => {
    if (sample.frame) settleScrub(sample.frame.time * 1000);
    listener(playheadMs());
  });
  const offScrub = timelineStore.subscribe((s, prev) => {
    if (s.scrubMs !== prev.scrubMs) listener(playheadMs());
  });
  return () => {
    offDraw();
    offScrub();
  };
}

/* ---------------- view ---------------- */

function setView(next: (view: TimelineView, run: RunSpan) => TimelineView): void {
  const run = currentRun();
  if (run === null) return;
  const view = timelineStore.getState().view;
  const after = next(view, run);
  if (after !== view) timelineStore.setState({ view: after });
}

/** Zooms about the playhead when it is in view (keeping Live follow), else about the centre. */
export function zoomBy(factor: number, anchor?: number): void {
  setView((view, run) => {
    if (anchor !== undefined) return zoomView(view, run, factor, anchor);
    const w = windowOf(view, run);
    const at = playheadMs();
    const inView = at !== null && at >= w.fromMs && at <= w.toMs;
    const a = inView ? (at - w.fromMs) / (w.toMs - w.fromMs) : 0.5;
    return zoomView(view, run, factor, a, inView);
  });
}

/** Pans by a share of the window's width (negative: earlier). */
export function panBy(share: number): void {
  setView((view, run) => {
    const w = windowOf(view, run);
    return panView(view, run, share * (w.toMs - w.fromMs));
  });
}

export function panByMs(ms: number): void {
  setView((view, run) => panView(view, run, ms));
}

export function fitRun(): void {
  timelineStore.setState({ view: FIT });
}

/** Live follow on, playhead brought into view. */
export function followLive(): void {
  const at = playheadMs();
  if (at !== null) setView((view, run) => startFollowing(view, run, at));
}

/** Slides a following window with the playhead (once per drawn frame). */
export function keepFollowing(at: number): void {
  setView((view, run) => followView(view, run, at));
}

/** Whether the playhead is kept in view: the whole run is shown, or Live follow is on. */
export const isFollowing = (view: TimelineView) => view.kind === "fit" || view.follow;

/* ---------------- stepping between recorded changes ---------------- */

/** The next (dir 1) or previous (dir −1) instant any lane changed, from `ms`; null when none. */
export function adjacentChange(h: Readonly<RunHistory>, ms: number, dir: 1 | -1): number | null {
  let best: number | null = null;
  const consider = (ts: readonly number[]) => {
    if (dir === 1) {
      const t = ts[firstAtOrAfter(ts, Math.floor(ms) + 1)];
      if (t !== undefined && (best === null || t < best)) best = t;
    } else {
      const t = ts[firstAtOrAfter(ts, Math.ceil(ms)) - 1];
      if (t !== undefined && (best === null || t > best)) best = t;
    }
  };
  for (const lane of Object.values(h.objects)) consider(lane.t);
  consider(h.system.t);
  return best;
}

/** Previous recorded change (←). */
export function stepBack(): void {
  const h = runHistoryView().history;
  const at = playheadMs();
  if (h === null || at === null) return;
  stopReverse();
  const t = adjacentChange(h, at, -1);
  seekTo(t ?? 0);
}

/**
 * Next recorded change (→); at the recorded edge the run itself takes one event, exactly like
 * Step, so → keeps working past what has been simulated.
 */
export function stepForward(): void {
  const h = runHistoryView().history;
  const at = playheadMs();
  if (at === null) return;
  stopReverse();
  const t = h === null ? null : adjacentChange(h, at, 1);
  if (h !== null && t !== null && t < h.nowMs) seekTo(t);
  else source.stepRun();
}

/* ---------------- play, pause, J/K/L ---------------- */

const SPEEDS: readonly RunSpeed[] = [1, 2, 10, 100, 1000, "virtual"];
const faster = (s: RunSpeed): RunSpeed => SPEEDS[SPEEDS.indexOf(s) + 1] ?? s;
/** Model seconds per real second at `speed` (virtual: as fast as the sample's frames go). */
const modelRate = (s: RunSpeed) => (s === "virtual" ? 5400 : SPEED_FACTOR[s]);

let reverseTimer: ReturnType<typeof setInterval> | undefined;
const REVERSE_TICK_MS = 100;

/** Moves the playhead machine; entering reverse play starts its clock, leaving it stops it. */
function movePlayhead(event: PlayheadEvent): void {
  const before = timelineStore.getState().playhead;
  const after = nextPlayhead(before, event);
  if (after === before) return;
  clearInterval(reverseTimer);
  reverseTimer = undefined;
  if (after.kind === "reversing") {
    reverseTimer = setInterval(() => {
      const at = playheadMs();
      if (at === null || at <= 0) return stopReverse();
      seekTo(at - modelRate(useRun.getState().speed) * REVERSE_TICK_MS);
    }, REVERSE_TICK_MS);
  }
  timelineStore.setState({ playhead: after });
}

const stopReverse = () => movePlayhead({ type: "stop" });
const isReversing = () => timelineStore.getState().playhead.kind === "reversing";

// Whatever sets the run going, stops or replaces it ends reverse play (toolbar Resume included).
useRun.subscribe((s, prev) => {
  const status = s.slow?.status ?? null;
  if (status !== (prev.slow?.status ?? null)) movePlayhead({ type: "run", status });
});

/** K: pause, and stop reverse play. */
export function pause(): void {
  stopReverse();
  if (useRun.getState().slow?.status === "running") source.pauseRun();
}

/**
 * Play on a run that ended at its horizon plays it again from the start, as Run does. Sent to the
 * source directly (not through the scrub seeker), so the seek is queued before the resume.
 */
function replay(): void {
  stopReverse();
  timelineStore.setState({ scrubMs: null });
  source.seekRun(0);
  source.resumeRun();
}

/** L: play forward; again while playing: faster. */
export function playForward(): void {
  const status = useRun.getState().slow?.status ?? null;
  stopReverse();
  if (status === "running") useRun.getState().setSpeed(faster(useRun.getState().speed));
  else if (status === "paused") source.resumeRun();
  else if (status === "completed") replay();
}

/** J: play backward from the playhead; again while reversing: faster. */
export function playReverse(): void {
  const run = useRun.getState();
  if (isReversing()) {
    run.setSpeed(faster(run.speed));
    return;
  }
  if (run.slow?.status === "running") source.pauseRun();
  movePlayhead({ type: "reverse" });
}

/** Space: play or pause. */
export function playPause(): void {
  const status = useRun.getState().slow?.status ?? null;
  if (status === "running" || isReversing()) pause();
  else if (status === "paused") source.resumeRun();
  else if (status === "completed") replay();
}

/** Seek to the start of the run (Home). */
export function toStart(): void {
  stopReverse();
  seekTo(0);
}

/** A new run starts at the whole-run view with nothing scrubbed. */
export function resetTimeline(): void {
  stopReverse();
  timelineStore.setState({ view: FIT, scrubMs: null });
}

// A new run starts with the whole run in view, not the last run's zoom or scrub.
onHistoryCleared(resetTimeline);
