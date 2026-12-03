import { chain, constant, PART, project, seconds, unbounded } from "../dsl.ts";
import type { ReferenceFixture } from "../types.ts";

const line = (interarrival: number, processing: number, horizon: number, warmup = 0) =>
  project(
    "line",
    {
      entityTypes: PART,
      objects: [
        {
          kind: "source",
          id: "src",
          name: "Arrivals",
          entityType: "part",
          interarrival: constant(interarrival),
        },
        { kind: "queue", id: "buffer", name: "Buffer", capacity: unbounded },
        { kind: "processor", id: "proc", name: "Processor", processTime: constant(processing) },
        { kind: "sink", id: "exit", name: "Exit" },
      ],
      connections: chain("src", "buffer", "proc", "exit"),
    },
    { horizon: seconds(horizon), warmup: seconds(warmup) },
  );

/** PRD §9: one entity at t=0 then every 10 s, 8 s processing, [0, 100). */
export const deterministicLine: ReferenceFixture = {
  id: "deterministic-line",
  title: "Deterministic line",
  kind: "deterministic",
  project: line(10, 8, 100),
  expected: {
    arrivals: 10,
    completions: 10,
    inSystemAtEnd: 0,
    meanQueueWaitSeconds: 0,
    objects: { proc: { states: { busy: 80, starved: 20, blocked: 0 }, finalOccupancy: 0 } },
    entityTypes: { part: { completed: 10, meanCycleSeconds: 8, unfinished: 0 } },
  },
};

/** PRD §9: every 5 s, 10 s processing; the completion at t=100 is excluded. */
export const bottleneck: ReferenceFixture = {
  id: "bottleneck",
  title: "Bottleneck",
  kind: "deterministic",
  project: line(5, 10, 100),
  expected: {
    arrivals: 20,
    completions: 9,
    inSystemAtEnd: 11,
    objects: {
      proc: { states: { busy: 100, starved: 0 }, finalOccupancy: 1, entered: 10, exited: 9 },
      buffer: { finalOccupancy: 10 },
    },
    entityTypes: { part: { completed: 9, unfinished: 11 } },
  },
};

/**
 * Bottleneck observed over [50, 100): statistics reset at the warm-up time,
 * with 6 entities already inside (arrivals 0..45 minus completions 10..40).
 */
export const warmupReset: ReferenceFixture = {
  id: "warmup-reset",
  title: "Warm-up reset",
  kind: "deterministic",
  project: line(5, 10, 100, 50),
  expected: {
    inSystemAtStart: 6,
    arrivals: 10,
    completions: 5,
    inSystemAtEnd: 11,
    objects: { proc: { states: { busy: 50 } } },
  },
};
