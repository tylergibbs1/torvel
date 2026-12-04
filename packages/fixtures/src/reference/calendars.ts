import { chain, constant, PART, project, seconds, unbounded } from "../dsl.ts";
import type { ReferenceFixture } from "../types.ts";

const TRACE = { kind: "bounded", maxEntries: 1000 } as const;
const arrivalsEvery = (s: number, maxArrivals?: number) =>
  ({
    kind: "source",
    id: "src",
    name: "Arrivals",
    entityType: "part",
    interarrival: constant(s),
    ...(maxArrivals === undefined ? {} : { maxArrivals }),
  }) as const;
const BUFFER = { kind: "queue", id: "buf", name: "Buffer", capacity: unbounded } as const;

/**
 * A 10 s cycle that is all shift but for a break at [3, 5), and a dated
 * exception at [16, 17). Parts every 2 s, 1 s each. The part at 4 waits for
 * the break to end (5-6), the part at 14 for the second break (15-16) and the
 * part at 16 for the exception (17-18); the rest start on arrival. Cycle times
 * 1,1,2,1,1, 1,1,2,2,1: mean 1.3 s. Off time 2 + 2 + 1 = 5 s, busy 10 s.
 */
export const breaksAndExceptions: ReferenceFixture = {
  id: "breaks-and-exceptions",
  title: "Breaks and dated exceptions stop new work",
  kind: "deterministic",
  project: project(
    "breaks",
    {
      entityTypes: PART,
      objects: [
        arrivalsEvery(2),
        BUFFER,
        { kind: "processor", id: "proc", name: "Press", processTime: constant(1), schedule: "day" },
        { kind: "sink", id: "exit", name: "Exit" },
      ],
      connections: chain("src", "buf", "proc", "exit"),
      schedules: [
        {
          id: "day",
          name: "Day",
          cycle: seconds(10),
          shifts: [{ start: seconds(0), end: seconds(10) }],
          breaks: [{ start: seconds(3), end: seconds(5) }],
          exceptions: [{ start: seconds(16), end: seconds(17) }],
        },
      ],
    },
    { horizon: seconds(20) },
  ),
  expected: {
    completions: 10,
    entityTypes: { part: { completed: 10, meanCycleSeconds: 1.3 } },
    objects: { proc: { states: { busy: 10, offShift: 5, starved: 5 } } },
  },
};

/**
 * Two operators, but only one on duty in [0, 5) of each 10 s cycle. Parts at
 * 0 and 1 s each need an operator for 6 s at a two-slot station. The first
 * starts at once (0-6); the second waits for the second operator to come on
 * duty at 5 and finishes at 11. Cycle times 6 and 10 s.
 */
export const shiftCapacity: ReferenceFixture = {
  id: "shift-capacity",
  title: "A shift puts fewer pool units on duty",
  kind: "deterministic",
  project: project(
    "shift capacity",
    {
      entityTypes: PART,
      objects: [
        arrivalsEvery(1, 2),
        BUFFER,
        { kind: "resourcePool", id: "op", name: "Operators", capacity: 2, schedule: "crew" },
        {
          kind: "processor",
          id: "proc",
          name: "Bench",
          capacity: 2,
          processTime: constant(6),
          resources: [{ pool: "op", quantity: 1 }],
        },
        { kind: "sink", id: "exit", name: "Exit" },
      ],
      connections: chain("src", "buf", "proc", "exit"),
      schedules: [
        {
          id: "crew",
          name: "Crew",
          cycle: seconds(10),
          shifts: [
            { start: seconds(0), end: seconds(5), capacity: 1 },
            { start: seconds(5), end: seconds(10) },
          ],
        },
      ],
    },
    { horizon: seconds(12) },
  ),
  expected: {
    completions: 2,
    entityTypes: { part: { completed: 2, meanCycleSeconds: 8 } },
    objects: { op: { utilizationScheduled: 12 / (5 * 1 + 5 * 2 + 2 * 1) } },
  },
};

/**
 * Maintenance every 5 s of calendar time for 2 s on a 3 s station that never
 * starves. Due at 5 during the job 3-6, it waits for that job and runs 6-8;
 * next due 13 during 11-14, it runs 14-16; next due 21, past the horizon.
 * Jobs end at 3, 6, 11, 14 and 19: five completions, 4 s down.
 */
export const plannedMaintenance: ReferenceFixture = {
  id: "planned-maintenance",
  title: "Planned maintenance waits for the job in progress",
  kind: "deterministic",
  project: project(
    "maintenance",
    {
      entityTypes: PART,
      objects: [
        arrivalsEvery(1),
        BUFFER,
        {
          kind: "processor",
          id: "proc",
          name: "Lathe",
          processTime: constant(3),
          maintenance: { every: seconds(5), duration: constant(2) },
        },
        { kind: "sink", id: "exit", name: "Exit" },
      ],
      connections: chain("src", "buf", "proc", "exit"),
    },
    { horizon: seconds(20), trace: TRACE },
  ),
  expected: {
    completions: 5,
    objects: { proc: { states: { busy: 16, down: 4 } } },
    trace: {
      kinds: ["maintenanceStart", "maintenanceEnd"],
      rows: [
        [6000, "maintenanceStart", "proc", null],
        [8000, "maintenanceEnd", "proc", null],
        [14000, "maintenanceStart", "proc", null],
        [16000, "maintenanceEnd", "proc", null],
      ],
    },
  },
};

/**
 * Changeovers: red then blue takes 3 s, blue then red 2 s, same colour none.
 * Red parts at 0, 1, 2 s, a blue one at 1.5 s, 1 s each. Red 0-1, red 1-2,
 * blue sets up 2-5 and runs 5-6, red sets up 6-8 and runs 8-9. Busy 4 s,
 * setup 5 s, starved 1 s of 10. Ids: red 0, 1, blue 2, red 3.
 */
export const setupMatrix: ReferenceFixture = {
  id: "setup-matrix",
  title: "Sequence-dependent setup by entity type",
  kind: "deterministic",
  project: project(
    "setup matrix",
    {
      entityTypes: [
        { id: "red", name: "Red" },
        { id: "blue", name: "Blue" },
      ],
      objects: [
        {
          kind: "source",
          id: "src_red",
          name: "Red parts",
          entityType: "red",
          interarrival: constant(1),
          maxArrivals: 3,
        },
        {
          kind: "source",
          id: "src_blue",
          name: "Blue parts",
          entityType: "blue",
          interarrival: constant(100),
          startAt: { value: 1.5, unit: "s" },
          maxArrivals: 1,
        },
        BUFFER,
        {
          kind: "processor",
          id: "proc",
          name: "Paint",
          processTime: constant(1),
          setup: {
            changeovers: [
              { from: "red", to: "blue", time: constant(3) },
              { from: "blue", to: "red", time: constant(2) },
            ],
          },
        },
        { kind: "sink", id: "exit", name: "Exit" },
      ],
      connections: [
        ...chain("src_red", "buf", "proc", "exit"),
        { id: "c_src_blue_buf", from: "src_blue", to: "buf" },
      ],
    },
    { horizon: seconds(10), trace: TRACE },
  ),
  expected: {
    completions: 4,
    entityTypes: {
      red: { completed: 3, meanCycleSeconds: 3 },
      blue: { completed: 1, meanCycleSeconds: 4.5 },
    },
    objects: { proc: { states: { busy: 4, setup: 5, starved: 1 } } },
    trace: {
      kinds: ["setup"],
      rows: [
        [2000, "setup", "proc", 2],
        [6000, "setup", "proc", 3],
      ],
    },
  },
};
