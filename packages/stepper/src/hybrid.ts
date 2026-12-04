/**
 * The one time-advance rule for runs that mix fixed-step (continuous) parts with
 * discrete events. docs/hybrid-time.md states it and cites its sources; this file is
 * the whole implementation.
 *
 * Time is integer ticks (1 ms in a Torvel run). At every instant `t`:
 *   1. Step phase: every continuous part whose step boundary is `t` integrates from
 *      `t - h` to `t`. All due parts `prepare` before any `commit`s, so a part never
 *      sees another's value at `t` while computing its own (order-free).
 *   2. Discrete phases at `t` (DES phases, then agent timers, then agent messages),
 *      ties by insertion order; events see the continuous state at `t`.
 *   3. Condition phase: condition-triggered transitions are evaluated until none fires.
 * Phases 2 and 3 are the calendar's job (`DiscreteCalendar.runInstant`). An event
 * between boundaries sees the state of the last boundary (zero-order hold).
 */

/** Global order of phases inside one instant (lower runs first). */
export const HybridPhase = {
  /** Continuous parts integrate to this instant. */
  Step: -1,
  /** The DES engine's phases, mirrored from `@torvel/engine` `Phase`. */
  Departure: 0,
  Failure: 1,
  Arrival: 2,
  Dispatch: 3,
  /** Agent statechart timeouts and rate transitions. */
  AgentTimer: 4,
  /** Agent message deliveries. */
  AgentMessage: 5,
} as const;
export type HybridPhase = (typeof HybridPhase)[keyof typeof HybridPhase];

/** A fixed-step part (a system dynamics model, a movement integrator). */
export interface ContinuousComponent {
  /** Stable id; due parts commit in ascending id order. */
  readonly id: string;
  /** Step size in ticks: a positive integer. */
  readonly stepTicks: number;
  /** Compute the state at `to` from the state at `to - stepTicks`, without publishing it. */
  prepare(to: number): void;
  /** Publish the prepared state. */
  commit(): void;
}

/** The discrete side: an event calendar ordered by (time, phase, seq). */
export interface DiscreteCalendar {
  /** Time of the earliest pending event, or undefined when there is none. */
  nextTime(): number | undefined;
  /**
   * Runs every event at `t` (including ones scheduled at `t` while it runs), then the
   * condition phase. Also called at step boundaries with no events, so conditions on
   * continuous values are seen at the boundary where they first hold.
   */
  runInstant(t: number): void;
}

export interface HybridRun {
  /** First instant (ticks). The calendar always runs it; no step ends at `start`. */
  readonly start: number;
  /** Horizon (ticks). Steps ending at `until` run; events at `until` do not (`t < horizon`). */
  readonly until: number;
  readonly calendar?: DiscreteCalendar;
  readonly components?: readonly ContinuousComponent[];
}

export interface HybridStats {
  /** Instants the calendar ran. */
  readonly instants: number;
  /** Component steps taken, summed over components. */
  readonly steps: number;
}

export class HybridError extends Error {
  override readonly name = "HybridError";
}

function checkRun(run: HybridRun): readonly ContinuousComponent[] {
  const { start, until } = run;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(until) || until <= start) {
    throw new HybridError(`start and until must be integer ticks with until > start`);
  }
  const components = [...(run.components ?? [])].sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );
  const ids = new Set<string>();
  for (const c of components) {
    if (ids.has(c.id)) throw new HybridError(`two continuous parts share the id ${c.id}`);
    ids.add(c.id);
    if (!Number.isSafeInteger(c.stepTicks) || c.stepTicks <= 0) {
      throw new HybridError(`${c.id}: the step must be a positive whole number of ticks`);
    }
    if ((until - start) % c.stepTicks !== 0) {
      throw new HybridError(`${c.id}: the run length is not a whole number of steps`);
    }
  }
  return components;
}

/** Advances a calendar and fixed-step parts together under the rule above. */
export function runHybrid(run: HybridRun): HybridStats {
  const components = checkRun(run);
  const { calendar, until } = run;
  const boundary = components.map((c) => run.start + c.stepTicks);
  let instants = 0;
  let steps = 0;
  let now = run.start;
  // The first instant always runs, so conditions on the initial state are seen.
  if (calendar !== undefined) {
    calendar.runInstant(now);
    instants++;
  }
  for (;;) {
    let t = Number.POSITIVE_INFINITY;
    for (const b of boundary) if (b < t) t = b;
    const event = calendar?.nextTime();
    if (event !== undefined && event < until && event < t) t = event;
    if (t > until || (t === until && !boundary.includes(until))) break;
    if (t < now) throw new HybridError(`the calendar went back in time (${t} < ${now})`);
    now = t;
    const due = components.filter((_, i) => boundary[i] === t);
    for (const c of due) c.prepare(t);
    for (const c of due) c.commit();
    for (let i = 0; i < components.length; i++) {
      if (boundary[i] === t) boundary[i] = t + (components[i] as ContinuousComponent).stepTicks;
    }
    steps += due.length;
    if (calendar !== undefined && t < until) {
      calendar.runInstant(t);
      instants++;
    }
    if (t === until) break;
  }
  return { instants, steps };
}
