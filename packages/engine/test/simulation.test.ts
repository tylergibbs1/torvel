import type { ObjectId } from "@torvel/contracts";
import { describe, expect, it } from "vitest";
import { createSimulation, type EngineModel, runReplication } from "../src/index.ts";

const id = (s: string) => s as ObjectId;

/** Source every 10 s → unbounded queue → 8 s processor → sink, plus an exponential variant. */
function line(stochastic = false): EngineModel {
  return {
    entityTypes: [{ id: "part" as never, attributes: [] }],
    pools: [],
    schedules: [],
    nodes: [
      {
        kind: "source",
        id: id("src"),
        next: 1,
        entityType: 0,
        interarrival: stochastic
          ? { kind: "exponential", mean: 10_000 }
          : { kind: "constant", ticks: 10_000 },
        startAt: 0,
        maxArrivals: null,
        assign: [],
        whenBlocked: "queueAtSource",
      },
      {
        kind: "queue",
        id: id("buf"),
        next: 2,
        capacity: Number.POSITIVE_INFINITY,
        discipline: { kind: "fifo" },
        whenFull: "block",
        timeout: null,
      },
      {
        kind: "processor",
        id: id("proc"),
        next: 3,
        slots: 1,
        processTime: stochastic
          ? { kind: "exponential", mean: 8_000 }
          : { kind: "constant", ticks: 8_000 },
        resources: [],
        schedule: null,
        downtime: null,
        maintenance: null,
        setup: null,
        releaseOn: "exit",
        resourcePriority: null,
      },
      { kind: "sink", id: id("exit"), disposition: "completed" },
    ],
  };
}

describe("observation never changes results", () => {
  it("advancing in chunks with snapshots equals a straight run", () => {
    const model = line(true);
    const straight = createSimulation(model, { seed: 9, horizon: 3_600_000 });
    straight.runToHorizon();

    const watched = createSimulation(model, { seed: 9, horizon: 3_600_000 });
    for (let t = 0; t <= 3_600_000; t += 16_667) {
      watched.advanceTo(t);
      watched.snapshot();
      watched.results();
    }
    watched.advanceTo(3_600_000);
    expect(watched.finished).toBe(true);
    expect(watched.eventCount).toBe(straight.eventCount);
    expect(watched.results()).toEqual(straight.results());
  });

  it("stepping event by event equals a straight run", () => {
    const model = line(true);
    const a = createSimulation(model, { seed: 3, horizon: 600_000 });
    a.runToHorizon();
    const b = createSimulation(model, { seed: 3, horizon: 600_000 });
    let steps = 0;
    while (b.step()) steps++;
    expect(steps).toBe(a.eventCount);
    expect(b.results()).toEqual(a.results());
  });
});

describe("snapshot", () => {
  it("reports object states and entity progress at any instant", () => {
    const sim = createSimulation(line(), { seed: 1, horizon: 100_000 });
    sim.advanceTo(4_000);
    const s = sim.snapshot();
    expect(s.timeMs).toBe(4_000);
    expect(s.objects[id("proc")]).toEqual({ state: "busy", occupancy: 1, capacity: 1 });
    expect(s.objects[id("buf")]).toEqual({ state: "idle", occupancy: 0, capacity: null });
    expect(s.entities).toEqual([
      { id: 0, type: "part", objectId: "proc", activity: "processing", progress: 0.5 },
    ]);

    sim.advanceTo(9_000);
    expect(sim.snapshot().objects[id("proc")]?.state).toBe("starved");
    expect(sim.snapshot().entities).toEqual([]);
  });

  it("cannot move backwards", () => {
    const sim = createSimulation(line(), { seed: 1, horizon: 100_000 });
    sim.advanceTo(50_000);
    expect(() => sim.advanceTo(10_000)).toThrow(/backwards/);
  });
});

describe("termination", () => {
  it("bounds zero-duration loops with a livelock error naming the objects", () => {
    const model: EngineModel = {
      entityTypes: [{ id: "part" as never, attributes: [] }],
      pools: [],
      schedules: [],
      nodes: [
        {
          kind: "source",
          id: id("src"),
          next: 1,
          entityType: 0,
          interarrival: { kind: "constant", ticks: 1000 },
          startAt: 0,
          maxArrivals: null,
          assign: [],
          whenBlocked: "queueAtSource",
        },
        {
          kind: "queue",
          id: id("q1"),
          next: 2,
          capacity: 10,
          discipline: { kind: "fifo" },
          whenFull: "block",
          timeout: null,
        },
        {
          kind: "queue",
          id: id("q2"),
          next: 1,
          capacity: 10,
          discipline: { kind: "fifo" },
          whenFull: "block",
          timeout: null,
        },
      ],
    };
    const outcome = runReplication(model, { seed: 1, horizon: 10_000, maxEventsPerInstant: 1000 });
    expect(outcome.status).toBe("failed");
    if (outcome.status !== "failed") return;
    expect(outcome.error.code).toBe("livelock");
    expect(outcome.error.message).toMatch(/t=0 ms.*q1.*q2|t=0 ms.*q2.*q1/);
  });

  it("stops promptly when cancelled and reports partial results", () => {
    let checks = 0;
    const outcome = runReplication(
      line(true),
      { seed: 1, horizon: 3_600_000_000 },
      { isCancelled: () => ++checks > 2, checkEvery: 1000 },
    );
    expect(outcome.status).toBe("cancelled");
    if (outcome.status !== "cancelled") return;
    expect(outcome.result.status).toBe("cancelled");
    expect(outcome.result.eventCount).toBe(3000);
    expect(outcome.result.window.endSeconds).toBeLessThan(3_600_000);
    expect(outcome.result.conservation.balanced).toBe(true);
  });

  it("rejects invalid options at the boundary", () => {
    expect(() => createSimulation(line(), { seed: 1, horizon: 1000, warmup: 1000 })).toThrow(
      /warmup/,
    );
    expect(() => createSimulation(line(), { seed: -1, horizon: 1000 })).toThrow(/seed/);
    expect(() => createSimulation(line(), { seed: 1, horizon: 0.5 })).toThrow(/horizon/);
  });
});

describe("trace", () => {
  it("is bounded and says when it is incomplete", () => {
    const sim = createSimulation(line(), { seed: 1, horizon: 100_000, traceLimit: 3 });
    sim.runToHorizon();
    const t = sim.trace();
    expect(t?.entries).toHaveLength(3);
    expect(t?.complete).toBe(false);
    expect(t?.dropped).toBeGreaterThan(0);
    expect(createSimulation(line(), { seed: 1, horizon: 1000 }).trace()).toBeNull();
  });
});

describe("WIP time series", () => {
  it("reports the time-weighted WIP of each equal bucket of the observation window", () => {
    // One part every 10 s, processed in 8 s: WIP is 1 for 8 s and 0 for 2 s of every 10 s.
    const sim = createSimulation(line(), { seed: 1, horizon: 40_000, wipBuckets: 4 });
    sim.runToHorizon();
    expect(sim.results().wipSeries).toEqual({
      startSeconds: 0,
      bucketSeconds: 10,
      means: [0.8, 0.8, 0.8, 0.8],
    });
  });

  it("covers only [warm-up, horizon) and omits the series unless asked", () => {
    const sim = createSimulation(line(), {
      seed: 1,
      horizon: 40_000,
      warmup: 20_000,
      wipBuckets: 2,
    });
    sim.runToHorizon();
    expect(sim.results().wipSeries).toEqual({
      startSeconds: 20,
      bucketSeconds: 10,
      means: [0.8, 0.8],
    });
    const plain = createSimulation(line(), { seed: 1, horizon: 40_000 });
    plain.runToHorizon();
    expect(plain.results().wipSeries).toBeUndefined();
  });
});
