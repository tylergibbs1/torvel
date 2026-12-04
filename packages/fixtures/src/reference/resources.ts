import { chain, constant, PART, project, seconds } from "../dsl.ts";
import type { ReferenceFixture } from "../types.ts";

/**
 * Two stations share one operator. Both get a part at t=0; P1 seizes the
 * operator, P2 waits (its source holds the part) until P1 releases at t=4.
 */
export const resourceContention: ReferenceFixture = {
  id: "resource-contention",
  title: "Resource contention",
  kind: "deterministic",
  project: project(
    "contention",
    {
      entityTypes: PART,
      objects: [
        {
          kind: "source",
          id: "s1",
          name: "S1",
          entityType: "part",
          interarrival: constant(10),
          whenBlocked: "pauseArrivals",
        },
        {
          kind: "source",
          id: "s2",
          name: "S2",
          entityType: "part",
          interarrival: constant(10),
          whenBlocked: "pauseArrivals",
        },
        { kind: "resourcePool", id: "operators", name: "Operators", capacity: 1 },
        {
          kind: "processor",
          id: "p1",
          name: "P1",
          processTime: constant(4),
          resources: [{ pool: "operators", quantity: 1 }],
        },
        {
          kind: "processor",
          id: "p2",
          name: "P2",
          processTime: constant(4),
          resources: [{ pool: "operators", quantity: 1 }],
        },
        { kind: "sink", id: "exit", name: "Exit" },
      ],
      connections: [...chain("s1", "p1", "exit"), ...chain("s2", "p2", "exit")],
    },
    { horizon: seconds(40) },
  ),
  expected: {
    arrivals: 8,
    completions: 8,
    inSystemAtEnd: 0,
    objects: {
      p1: { states: { busy: 16, waitingResource: 0, starved: 24 } },
      p2: { states: { busy: 16, waitingResource: 4, starved: 20 } },
      operators: { utilizationCalendar: 0.8 },
    },
  },
};

/**
 * Atomic multi-resource acquisition. P2 takes B at t=0. P1 needs A and B, so
 * it is refused and holds nothing; P3 can therefore take A at t=1. P1 starts
 * when B is released at t=5.
 */
export const atomicAcquisition: ReferenceFixture = {
  id: "atomic-acquisition",
  title: "Atomic multi-resource acquisition",
  kind: "deterministic",
  project: project(
    "atomic",
    {
      entityTypes: PART,
      objects: [
        {
          kind: "source",
          id: "sy",
          name: "SY",
          entityType: "part",
          interarrival: constant(100),
          maxArrivals: 1,
        },
        {
          kind: "source",
          id: "sx",
          name: "SX",
          entityType: "part",
          interarrival: constant(100),
          maxArrivals: 1,
        },
        {
          kind: "source",
          id: "sz",
          name: "SZ",
          entityType: "part",
          interarrival: constant(100),
          maxArrivals: 1,
          startAt: seconds(1),
        },
        { kind: "resourcePool", id: "pool_a", name: "A", capacity: 1 },
        { kind: "resourcePool", id: "pool_b", name: "B", capacity: 1 },
        {
          kind: "processor",
          id: "p1",
          name: "P1",
          processTime: constant(5),
          resources: [
            { pool: "pool_a", quantity: 1 },
            { pool: "pool_b", quantity: 1 },
          ],
        },
        {
          kind: "processor",
          id: "p2",
          name: "P2",
          processTime: constant(5),
          resources: [{ pool: "pool_b", quantity: 1 }],
        },
        {
          kind: "processor",
          id: "p3",
          name: "P3",
          processTime: constant(2),
          resources: [{ pool: "pool_a", quantity: 1 }],
        },
        { kind: "sink", id: "exit", name: "Exit" },
      ],
      connections: [
        ...chain("sx", "p1", "exit"),
        ...chain("sy", "p2", "exit"),
        ...chain("sz", "p3", "exit"),
      ],
    },
    { horizon: seconds(20), trace: { kind: "bounded", maxEntries: 1000 } },
  ),
  expected: {
    completions: 3,
    trace: {
      kinds: ["start"],
      rows: [
        [0, "start", "p2", 0],
        [1000, "start", "p3", 2],
        [5000, "start", "p1", 1],
      ],
    },
  },
};

/**
 * Failures every 10 s of calendar time after each repair, 3 s repairs, 15 s
 * processing, arrivals every 20 s, [0, 40). Interrupted work resumes with its
 * remaining time: part 0 finishes at 18; part 1 is interrupted twice.
 */
export const downtimeResume: ReferenceFixture = {
  id: "downtime-resume",
  title: "Downtime with preemptive resume",
  kind: "deterministic",
  project: project(
    "downtime",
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
          downtime: { timeBetweenFailures: constant(10), timeToRepair: constant(3) },
        },
        { kind: "sink", id: "exit", name: "Exit" },
      ],
      connections: chain("src", "proc", "exit"),
    },
    { horizon: seconds(40), trace: { kind: "bounded", maxEntries: 1000 } },
  ),
  expected: {
    arrivals: 2,
    completions: 1,
    inSystemAtEnd: 1,
    objects: {
      proc: { states: { down: 9, busy: 29, starved: 2 }, utilizationScheduled: 29 / 31 },
    },
    trace: {
      kinds: ["start", "finish", "fail", "repair"],
      rows: [
        [0, "start", "proc", 0],
        [10000, "fail", "proc", null],
        [13000, "repair", "proc", null],
        [18000, "finish", "proc", 0],
        [20000, "start", "proc", 1],
        [23000, "fail", "proc", null],
        [26000, "repair", "proc", null],
        [36000, "fail", "proc", null],
        [39000, "repair", "proc", null],
      ],
    },
  },
};

/**
 * Shift [0, 10) in a 20 s cycle; 3 s processing; shifts are non-preemptive, so
 * the part started at 9 finishes at 12. Available time includes that overrun.
 */
export const shiftCalendar: ReferenceFixture = {
  id: "shift-calendar",
  title: "Shift calendar",
  kind: "deterministic",
  project: project(
    "shifts",
    {
      entityTypes: PART,
      objects: [
        {
          kind: "source",
          id: "src",
          name: "Arrivals",
          entityType: "part",
          interarrival: constant(1),
        },
        { kind: "queue", id: "buf", name: "Buffer", capacity: { kind: "unbounded" } },
        {
          kind: "processor",
          id: "proc",
          name: "Machine",
          processTime: constant(3),
          schedule: "day",
        },
        { kind: "sink", id: "exit", name: "Exit" },
      ],
      connections: chain("src", "buf", "proc", "exit"),
      schedules: [
        {
          id: "day",
          name: "Day",
          cycle: seconds(20),
          shifts: [{ start: seconds(0), end: seconds(10) }],
        },
      ],
    },
    { horizon: seconds(40) },
  ),
  expected: {
    completions: 8,
    objects: {
      proc: { states: { busy: 24, offShift: 16, starved: 0 }, utilizationScheduled: 1 },
    },
  },
};
