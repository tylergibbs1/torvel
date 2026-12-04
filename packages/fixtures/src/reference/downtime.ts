import { chain, constant, exponential, finite, PART, project, seconds, unbounded } from "../dsl.ts";
import { AGREED_TOLERANCE, relative } from "../oracle/equivalence.ts";
import type { ReferenceFixture } from "../types.ts";
import { closedForm } from "./checks.ts";

const LONG_RUN = {
  horizon: seconds(20_000),
  warmup: seconds(2_000),
  replications: 30,
  seedPolicy: { kind: "sequential", baseSeed: 20_261_204 },
} as const;

/** Mean up time (TBF) and repair time (TTR), seconds; service is a constant 1 s. */
const TBF = 9;
const TTR = 1;
/** Light load: Poisson arrivals at 0.5/s, so each second the station has 0.5 s of work. */
const LIGHT = 0.5;

type Clock = "calendar" | "busy";
type Preemption = "resume" | "none";

/**
 * One station, constant 1 s service, failures TBF exponential(9 s) and TTR
 * constant 1 s. `light` feeds Poisson arrivals at 0.5/s through an unbounded
 * queue; saturated keeps a one-place queue full from a pausing 1 ms source.
 */
function downtimeLine(
  name: string,
  load: "light" | "saturated",
  clock: Clock,
  preemption: Preemption,
) {
  const feed =
    load === "light"
      ? ({
          kind: "source",
          id: "src",
          name: "Arrivals",
          entityType: "part",
          interarrival: exponential(1 / LIGHT),
        } as const)
      : ({
          kind: "source",
          id: "src",
          name: "Arrivals",
          entityType: "part",
          interarrival: constant(1, "ms"),
          whenBlocked: "pauseArrivals",
        } as const);
  return project(
    name,
    {
      entityTypes: PART,
      objects: [
        feed,
        {
          kind: "queue",
          id: "queue",
          name: "Queue",
          capacity: load === "light" ? unbounded : finite(1),
        },
        {
          kind: "processor",
          id: "machine",
          name: "Machine",
          processTime: constant(1),
          downtime: {
            timeBetweenFailures: exponential(TBF),
            timeToRepair: constant(TTR),
            clock,
            preemption,
          },
        },
        { kind: "sink", id: "exit", name: "Exit" },
      ],
      connections: chain("src", "queue", "machine", "exit"),
    },
    LONG_RUN,
  );
}

const down = { kind: "stateShare", objectId: "machine", state: "down" } as const;
const throughput = { kind: "throughputPerHour" } as const;
/** Down shares are small (0.05–0.1), so their margin is relative rather than the absolute share margin. */
const DOWN_SHARE = relative(0.05);

/**
 * F4, calendar clock. Up and down periods alternate whatever the load, so the
 * down share is TTR/(TBF + TTR) = 0.1 at light load too; throughput is the
 * arrival rate, 1800/h.
 */
export const availabilityCalendarLight: ReferenceFixture = {
  id: "availability-calendar-light",
  title: "Calendar failure clock: availability independent of load (light)",
  kind: "analytic",
  project: downtimeLine("calendar light", "light", "calendar", "resume"),
  expected: {
    checks: [
      closedForm(down, TTR / (TBF + TTR), DOWN_SHARE),
      closedForm(throughput, LIGHT * 3600, AGREED_TOLERANCE.rate),
    ],
  },
};

/**
 * F4, calendar clock, saturated. Down share 0.1 again; the station works
 * whenever it is up and preempt-resume loses no work, so throughput is
 * 0.9 parts/s = 3240/h.
 */
export const availabilityCalendarSaturated: ReferenceFixture = {
  id: "availability-calendar-saturated",
  title: "Calendar failure clock: availability independent of load (saturated)",
  kind: "analytic",
  project: downtimeLine("calendar saturated", "saturated", "calendar", "resume"),
  expected: {
    checks: [
      closedForm(down, TTR / (TBF + TTR), DOWN_SHARE),
      closedForm(throughput, (TBF / (TBF + TTR)) * 3600, AGREED_TOLERANCE.rate),
    ],
  },
};

/**
 * F4, busy clock at light load. Failures come once per 9 s of processing and
 * the station processes 0.5 s per second, so it is down (0.5/9)·TTR = 1/18 of
 * the time, about half the calendar-clock share.
 */
export const availabilityBusyLight: ReferenceFixture = {
  id: "availability-busy-light",
  title: "Busy failure clock: a lightly loaded station fails less",
  kind: "analytic",
  project: downtimeLine("busy light", "light", "busy", "resume"),
  expected: {
    checks: [
      closedForm(down, (LIGHT * 1 * TTR) / TBF, DOWN_SHARE),
      closedForm(throughput, LIGHT * 3600, AGREED_TOLERANCE.rate),
    ],
  },
};

const Q = Math.exp(-1 / TBF);
/** E⌈X⌉ for X ~ exponential(TBF): Σₖ P(X > k−1) = 1/(1 − e^(−1/TBF)) = 9.5093. */
const PARTS_PER_CYCLE = 1 / (1 - Q);

/**
 * Failures that let the current part finish (`preemption: "none"`), saturated,
 * calendar clock. After a repair parts start every second; the failure falls
 * due X ~ exponential(9) s later, the part in progress finishes at ⌈X⌉, then
 * the 1 s repair. Per cycle: E⌈X⌉ = 9.5093 parts in E⌈X⌉ + 1 seconds, so
 * throughput = 3600·9.5093/10.5093 = 3257.4/h and down share = 1/10.5093.
 */
export const failureFinishesCurrent: ReferenceFixture = {
  id: "failure-finishes-current",
  title: "Failure waits for the current part",
  kind: "analytic",
  project: downtimeLine("finish current", "saturated", "calendar", "none"),
  expected: {
    checks: [
      closedForm(down, TTR / (PARTS_PER_CYCLE + TTR), DOWN_SHARE),
      closedForm(
        throughput,
        (PARTS_PER_CYCLE / (PARTS_PER_CYCLE + TTR)) * 3600,
        AGREED_TOLERANCE.rate,
      ),
    ],
  },
};

/** Arrivals every 20 s, 15 s processing, failures 10 s apart, 3 s repairs, [0, 40). */
function shortDowntimeRun(
  name: string,
  downtime: { clock: Clock; preemption: Preemption; timeBetweenFailures: number },
) {
  return project(
    name,
    {
      entityTypes: PART,
      objects: [
        {
          kind: "source",
          id: "src",
          name: "Arrivals",
          entityType: "part",
          interarrival: constant(20),
        },
        {
          kind: "processor",
          id: "proc",
          name: "Machine",
          processTime: constant(15),
          downtime: {
            timeBetweenFailures: constant(downtime.timeBetweenFailures),
            timeToRepair: constant(3),
            clock: downtime.clock,
            preemption: downtime.preemption,
          },
        },
        { kind: "sink", id: "exit", name: "Exit" },
      ],
      connections: chain("src", "proc", "exit"),
    },
    { horizon: seconds(40), trace: { kind: "bounded", maxEntries: 1000 } },
  );
}

/**
 * The `downtime-resume` run with `preemption: "none"`. The failure due at 10
 * waits for part 0 (done at 15); down 15–18, next failure due 28. Part 1
 * starts at 20, the failure at 28 waits for it (done at 35); down 35–38.
 * Busy 30 s, down 6 s, starved 4 s.
 */
export const failureWaitsForPart: ReferenceFixture = {
  id: "failure-waits-for-part",
  title: "Non-preemptive failure (hand trace)",
  kind: "deterministic",
  project: shortDowntimeRun("waits for part", {
    clock: "calendar",
    preemption: "none",
    timeBetweenFailures: 10,
  }),
  expected: {
    completions: 2,
    objects: { proc: { states: { busy: 30, down: 6, starved: 4 } } },
    trace: {
      kinds: ["start", "finish", "fail", "repair"],
      rows: [
        [0, "start", "proc", 0],
        [15_000, "finish", "proc", 0],
        [15_000, "fail", "proc", null],
        [18_000, "repair", "proc", null],
        [20_000, "start", "proc", 1],
        [35_000, "finish", "proc", 1],
        [35_000, "fail", "proc", null],
        [38_000, "repair", "proc", null],
      ],
    },
  },
};

/**
 * Busy clock, 9 s of processing between failures, preempt-resume. Fail at 9,
 * repair 12, part 0 resumes with 6 s left and ends at 18 (clock 6 of 9 used).
 * Idle 18–20 does not count. Part 1 starts at 20, fail at 23 (3 more), repair
 * 26 with 12 s left; fail again at 35 (9 s of work), repair 38, 3 s left at
 * the horizon. Busy 29 s, down 9 s, starved 2 s. The calendar clock would fail
 * at 9, 21 and 33 instead (see `downtime-resume` for the 10 s case).
 */
export const busyClockHandTrace: ReferenceFixture = {
  id: "busy-clock-hand-trace",
  title: "Busy-time failure clock (hand trace)",
  kind: "deterministic",
  project: shortDowntimeRun("busy clock", {
    clock: "busy",
    preemption: "resume",
    timeBetweenFailures: 9,
  }),
  expected: {
    completions: 1,
    objects: { proc: { states: { busy: 29, down: 9, starved: 2 } } },
    trace: {
      kinds: ["start", "finish", "fail", "repair"],
      rows: [
        [0, "start", "proc", 0],
        [9000, "fail", "proc", null],
        [12_000, "repair", "proc", null],
        [18_000, "finish", "proc", 0],
        [20_000, "start", "proc", 1],
        [23_000, "fail", "proc", null],
        [26_000, "repair", "proc", null],
        [35_000, "fail", "proc", null],
        [38_000, "repair", "proc", null],
      ],
    },
  },
};
