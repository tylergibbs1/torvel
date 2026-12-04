/**
 * Named user-facing timings with budgets, recorded as `performance.measure` entries named
 * `torvel:<name>` so DevTools, the Console dock tab and `pnpm check:timings` read the same
 * numbers. A timing starts at a cause (a click, a finished job) and ends when its result is on
 * screen; an end without a pending start does nothing, so ends can sit on hot paths.
 */

import { MEASURE_PREFIX, TIMING_NAMES, TIMINGS, type TimingName } from "./timing-budgets.ts";

export interface Timing {
  readonly name: TimingName;
  readonly ms: number;
  readonly overBudget: boolean;
}

/** Wall-clock source and the measure sink; real `performance` in the app, fakes in tests. */
export interface Clock {
  now(): number;
  measure(name: string, start: number, end: number): void;
  afterPaint(fn: () => void): void;
}

const browserClock: Clock = {
  now: () => performance.now(),
  measure: (name, start, end) => {
    performance.measure(name, { start, end });
  },
  afterPaint: (fn) => {
    // The frame after the commit has been painted once the next one starts.
    requestAnimationFrame(() => requestAnimationFrame(fn));
  },
};

const LAST_KEPT = 20;

export function createTimings(clock: Clock) {
  // Page load counts from the navigation (time origin 0), so boot is pending from the start.
  const pending = new Map<TimingName, number>([["boot", 0]]);
  let recent: readonly Timing[] = [];
  const listeners = new Set<() => void>();

  const end = (name: TimingName) => {
    const start = pending.get(name);
    if (start === undefined) return;
    pending.delete(name);
    const now = clock.now();
    clock.measure(`${MEASURE_PREFIX}${name}`, start, now);
    const ms = Math.round(now - start);
    recent = [...recent, { name, ms, overBudget: ms > TIMINGS[name].budgetMs }].slice(-LAST_KEPT);
    for (const l of listeners) l();
  };

  return {
    /** Starts (or restarts) `name` now. */
    start(name: TimingName): void {
      pending.set(name, clock.now());
    },
    /** Starts `name` only when it is not already running: the first of a burst counts. */
    startOnce(name: TimingName): void {
      if (!pending.has(name)) pending.set(name, clock.now());
    },
    /** Drops a started timing whose result will not be shown. */
    cancel(name: TimingName): void {
      pending.delete(name);
    },
    isPending: (name: TimingName): boolean => pending.has(name),
    /** Ends `name` now: call where the result is already drawn (inside a render loop). */
    end,
    /** Ends `name` once the current commit is painted: call from a React effect. */
    endAfterPaint(name: TimingName): void {
      if (pending.has(name)) clock.afterPaint(() => end(name));
    },
    /** The latest timings, oldest first. */
    recent: (): readonly Timing[] => recent,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export type Timings = ReturnType<typeof createTimings>;

/** The app's timings. */
export const timings: Timings = createTimings(browserClock);

/** One row per timing: the latest value against its budget, for a console table or a panel. */
export function timingTable(list: readonly Timing[]) {
  return TIMING_NAMES.flatMap((name) => {
    const last = list.findLast((x) => x.name === name);
    return last
      ? [{ name, ms: last.ms, budgetMs: TIMINGS[name].budgetMs, over: last.overBudget }]
      : [];
  });
}

if (import.meta.env.DEV && typeof window !== "undefined") {
  let queued = false;
  timings.subscribe(() => {
    if (queued) return;
    queued = true;
    setTimeout(() => {
      queued = false;
      console.table(timingTable(timings.recent()));
    }, 1000);
  });
}
