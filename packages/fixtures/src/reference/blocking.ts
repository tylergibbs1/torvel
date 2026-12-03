import { chain, constant, finite, PART, project, seconds } from "../dsl.ts";
import type { ReferenceFixture } from "../types.ts";

/**
 * Source every 1 s into A (2 s) feeding B (5 s) with no buffer, [0, 30).
 * A finished part keeps A's slot until B frees: A alternates 2 s busy, 3 s blocked.
 * B starts at 2 and never idles again; completions at 7, 12, 17, 22, 27.
 */
export const zeroBufferBlocking: ReferenceFixture = {
  id: "zero-buffer-blocking",
  title: "Blocking without a buffer",
  kind: "deterministic",
  project: project(
    "zero buffer",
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
        { kind: "processor", id: "a", name: "A", processTime: constant(2) },
        { kind: "processor", id: "b", name: "B", processTime: constant(5) },
        { kind: "sink", id: "exit", name: "Exit" },
      ],
      connections: chain("src", "a", "b", "exit"),
    },
    { horizon: seconds(30) },
  ),
  expected: {
    arrivals: 8,
    completions: 5,
    inSystemAtEnd: 3,
    objects: {
      a: { states: { busy: 14, blocked: 16, starved: 0 } },
      b: { states: { busy: 28, starved: 2, blocked: 0 } },
    },
  },
};

/** As above with a one-place buffer between A and B. */
export const finiteBufferBlocking: ReferenceFixture = {
  id: "finite-buffer-blocking",
  title: "Finite buffer blocking",
  kind: "deterministic",
  project: project(
    "finite buffer",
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
        { kind: "processor", id: "a", name: "A", processTime: constant(2) },
        { kind: "queue", id: "buf", name: "Buffer", capacity: finite(1) },
        { kind: "processor", id: "b", name: "B", processTime: constant(5) },
        { kind: "sink", id: "exit", name: "Exit" },
      ],
      connections: chain("src", "a", "buf", "b", "exit"),
    },
    { horizon: seconds(30) },
  ),
  expected: {
    arrivals: 9,
    completions: 5,
    inSystemAtEnd: 4,
    meanQueueWaitSeconds: 23 / 6,
    objects: {
      a: { states: { busy: 16, blocked: 14, starved: 0 } },
      b: { states: { busy: 28, starved: 2 } },
      buf: { meanOccupancy: 26 / 30, finalOccupancy: 1, exited: 6 },
    },
  },
};

/**
 * Every 5 s into a one-place buffer before a 10 s processor. At t=10 the
 * departure (phase 0) runs before the arrival (phase 2), which finds the
 * buffer still full and waits at the source; dispatch (phase 3) then moves
 * the buffered part into the processor and the waiting part into the buffer.
 */
export const simultaneousEvents: ReferenceFixture = {
  id: "simultaneous-events",
  title: "Simultaneous events ordering",
  kind: "deterministic",
  project: project(
    "simultaneous",
    {
      entityTypes: PART,
      objects: [
        {
          kind: "source",
          id: "src",
          name: "Arrivals",
          entityType: "part",
          interarrival: constant(5),
        },
        { kind: "queue", id: "buf", name: "Buffer", capacity: finite(1) },
        { kind: "processor", id: "proc", name: "Processor", processTime: constant(10) },
        { kind: "sink", id: "exit", name: "Exit" },
      ],
      connections: chain("src", "buf", "proc", "exit"),
    },
    { horizon: seconds(20), trace: { kind: "bounded", maxEntries: 1000 } },
  ),
  expected: {
    arrivals: 4,
    completions: 1,
    trace: {
      kinds: ["arrive", "enter", "start", "finish", "complete"],
      rows: [
        [0, "arrive", "src", 0],
        [0, "enter", "buf", 0],
        [0, "start", "proc", 0],
        [5000, "arrive", "src", 1],
        [5000, "enter", "buf", 1],
        [10000, "finish", "proc", 0],
        [10000, "complete", "exit", 0],
        [10000, "arrive", "src", 2],
        [10000, "start", "proc", 1],
        [10000, "enter", "buf", 2],
        [15000, "arrive", "src", 3],
      ],
    },
  },
};
