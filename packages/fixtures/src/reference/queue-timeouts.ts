import { chain, constant, PART, project, seconds, unbounded } from "../dsl.ts";
import type { ReferenceFixture } from "../types.ts";

const TRACE = { kind: "bounded", maxEntries: 1000 } as const;
const ARRIVALS = {
  kind: "source",
  id: "src",
  name: "Arrivals",
  entityType: "part",
  interarrival: constant(1),
} as const;
const STATION = { kind: "processor", id: "p", name: "Station", processTime: constant(3) } as const;
const EXIT = { kind: "sink", id: "exit", name: "Exit" } as const;

/** Parts 2, 3, 5 and 6 wait 2.5 s without reaching the station: timed out at 4.5, 5.5, 7.5, 8.5 s. */
const TIMEOUTS = [
  [4500, "timeout", "q", 2],
  [5500, "timeout", "q", 3],
  [7500, "timeout", "q", 5],
  [8500, "timeout", "q", 6],
] as const;

/**
 * A part every second into a queue whose parts give up after 2.5 s, before a
 * 3 s station, [0, 10). The station takes parts 0, 1, 4 and 7 at 0, 3, 6 and
 * 9 (waits 0, 2, 2, 2: mean 1.5 s); 0, 1 and 4 complete. Parts 2, 3, 5 and 6
 * time out and leave the system, counted as dropped. At the end 7 is in
 * service and 8 and 9 wait.
 */
export const queueTimeoutLeaves: ReferenceFixture = {
  id: "queue-timeout-leaves",
  title: "Entities that wait too long leave the queue and the system",
  kind: "deterministic",
  project: project(
    "queue timeout leaves",
    {
      entityTypes: PART,
      objects: [
        ARRIVALS,
        {
          kind: "queue",
          id: "q",
          name: "Queue",
          capacity: unbounded,
          timeout: { kind: "leave", after: constant(2.5) },
        },
        STATION,
        EXIT,
      ],
      connections: chain("src", "q", "p", "exit"),
    },
    { horizon: seconds(10), trace: TRACE },
  ),
  expected: {
    arrivals: 10,
    completions: 3,
    dropped: 4,
    inSystemAtEnd: 3,
    meanQueueWaitSeconds: 1.5,
    objects: { q: { entered: 10, exited: 8, dropped: 4, timedOut: 4, finalOccupancy: 2 } },
    trace: { kinds: ["timeout"], rows: TIMEOUTS },
  },
};

/**
 * As above, but timed-out parts divert to a 3 s side station. Part 2 gets it
 * at 4.5 and finishes at 7.5; part 3, timed out at 5.5, finds it busy and
 * waits in the queue until 7.5, then holds it past the end. Parts 5 and 6
 * time out at 7.5 and 8.5 and are still waiting for it at 10 s. Completions:
 * 0, 1 and 4 at 3, 6 and 9 and part 2 at 7.5, cycle times 3, 5, 5 and 5.5 s.
 */
export const queueTimeoutDiverts: ReferenceFixture = {
  id: "queue-timeout-diverts",
  title: "Timed-out entities move to the divert object, waiting for it if it is busy",
  kind: "deterministic",
  project: project(
    "queue timeout diverts",
    {
      entityTypes: PART,
      objects: [
        ARRIVALS,
        {
          kind: "queue",
          id: "q",
          name: "Queue",
          capacity: unbounded,
          timeout: { kind: "divert", after: constant(2.5), to: "side" },
        },
        STATION,
        { kind: "processor", id: "side", name: "Side station", processTime: constant(3) },
        EXIT,
      ],
      connections: [
        ...chain("src", "q", "p", "exit"),
        ...chain("q", "side", "exit").map((c) => ({ ...c, id: `${c.id}_side` })),
      ],
    },
    { horizon: seconds(10), trace: TRACE },
  ),
  expected: {
    arrivals: 10,
    completions: 4,
    dropped: 0,
    inSystemAtEnd: 6,
    entityTypes: { part: { completed: 4, meanCycleSeconds: 4.625 } },
    objects: {
      q: { entered: 10, exited: 6, dropped: 0, timedOut: 4, finalOccupancy: 4 },
      side: { entered: 2 },
    },
    trace: { kinds: ["timeout"], rows: TIMEOUTS },
  },
};
