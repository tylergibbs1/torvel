import { chain, constant, PART, project, seconds, unbounded } from "../dsl.ts";
import type { ReferenceFixture } from "../types.ts";

/**
 * Five parts arrive every 2 s from 0 s, wait in Queue for a 3 s Station and leave through Exit.
 * The station takes them at 0, 3, 6, 9 and 12 s and lets them go at 3, 6, 9, 12 and 15 s. At
 * 6 s the departure runs before the arrival (phases), so the queue goes 1 → 0 → 1 there.
 *
 * Queue contents, held over: [2, 3) 1, [4, 9) 1 with [8, 9) 2, [9, 12) 1, else 0. Integral over
 * [0, 20): 1 + 2 + 2 + 2 + 3 = 10, so the time-weighted mean is 10 / 20 = 0.5, minimum 0,
 * maximum 2, final 0. Sampled every 1 s from 0 (the value in force at each second, after its
 * events): 0 0 1 0 1 1 1 1 2 1 1 1 0 0 0 0 0 0 0 0.
 *
 * Completions step at each departure: (0, 0), (3, 1), (6, 2), (9, 3), (12, 4), (15, 5).
 * The station is busy over [0, 15): 15 / 20 = 0.75 of the window.
 * Exit sees parts at 3, 6, 9, 12 and 15 s: a tally of now() counts 5, sums 45 s, mean 9 s,
 * min 3 s, max 15 s; with `when now() > 10 s` only 12 and 15 s count: 2 values summing 2.
 */
export const observersByHand: ReferenceFixture = {
  id: "observers-by-hand",
  title: "Datasets and user statistics match a hand trace",
  kind: "deterministic",
  project: project(
    "observers by hand",
    {
      entityTypes: PART,
      objects: [
        {
          kind: "source",
          id: "src",
          name: "Arrivals",
          entityType: "part",
          interarrival: constant(2),
          maxArrivals: 5,
        },
        { kind: "queue", id: "q", name: "Queue", capacity: unbounded },
        { kind: "processor", id: "p", name: "Station", processTime: constant(3) },
        { kind: "sink", id: "exit", name: "Exit" },
      ],
      connections: chain("src", "q", "p", "exit"),
      datasets: [
        { id: "done", name: "Completed", expr: "completed()" },
        {
          id: "queue",
          name: "Queue length",
          expr: 'contents("q")',
          sample: { kind: "interval", every: seconds(1) },
        },
      ],
      statistics: [
        { kind: "level", id: "qlen", name: "Queue length", value: 'contents("q")' },
        { kind: "level", id: "busy", name: "Station busy", value: 'state("p") = "busy"' },
        { kind: "tally", id: "exit_time", name: "Exit time", at: "exit", value: "now()" },
        {
          kind: "tally",
          id: "late",
          name: "Late exits",
          at: "exit",
          value: "1",
          when: "now() > 10 s",
        },
      ],
    },
    { horizon: seconds(20), trace: { kind: "bounded", maxEntries: 1000 } },
  ),
  expected: {
    completions: 5,
    datasets: {
      done: { timesSeconds: [0, 3, 6, 9, 12, 15], values: [0, 1, 2, 3, 4, 5], final: 5 },
      queue: {
        timesSeconds: Array.from({ length: 20 }, (_, i) => i),
        values: [0, 0, 1, 0, 1, 1, 1, 1, 2, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0],
        final: 0,
      },
    },
    statistics: {
      qlen: { kind: "level", unit: "number", mean: 0.5, min: 0, max: 2, final: 0 },
      busy: { kind: "level", unit: "number", mean: 0.75, min: 0, max: 1, final: 0 },
      exit_time: { kind: "tally", unit: "s", count: 5, sum: 45, mean: 9, min: 3, max: 15 },
      late: { kind: "tally", unit: "number", count: 2, sum: 2, mean: 1, min: 1, max: 1 },
    },
  },
};
