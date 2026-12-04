import { describe, expect, it } from "vitest";
import { ModelObject, ReplicationResult } from "../src/index.ts";

const queue = (extra: object) =>
  ModelObject.parse({
    kind: "queue",
    id: "q",
    name: "Q",
    capacity: { kind: "finite", value: 2 },
    ...extra,
  });

describe("queue rules", () => {
  it("loads a queue saved before whenFull and priorities existed unchanged", () => {
    expect(queue({ discipline: "lifo" })).toMatchObject({ discipline: "lifo", whenFull: "block" });
    expect(queue({})).toMatchObject({ discipline: "fifo", whenFull: "block" });
  });

  it("accepts a priority discipline and defaults its order to highest first", () => {
    expect(queue({ discipline: { kind: "priority", attribute: "rank" } })).toMatchObject({
      discipline: { kind: "priority", attribute: "rank", order: "highestFirst" },
    });
  });

  it.each([
    [{ discipline: "priority" }],
    [{ discipline: { kind: "priority" } }],
    [{ discipline: { kind: "priority", attribute: "rank", order: "random" } }],
    [{ whenFull: "balk" }],
  ])("rejects %j", (extra) => {
    expect(() => queue(extra)).toThrow();
  });

  it("accepts an optional resource priority on a processor", () => {
    const p = ModelObject.parse({
      kind: "processor",
      id: "p",
      name: "P",
      processTime: { kind: "constant", value: 1, unit: "s" },
      resourcePriority: { attribute: "rank", order: "lowestFirst" },
    });
    expect(p).toMatchObject({ resourcePriority: { attribute: "rank", order: "lowestFirst" } });
  });
});

describe("dropped entities in results", () => {
  const stored = {
    replication: 0,
    seed: 1,
    status: "completed",
    window: { startSeconds: 0, endSeconds: 10 },
    eventCount: 0,
    system: {
      arrivals: 0,
      completions: 0,
      scrapped: 0,
      throughputPerHour: 0,
      wip: { mean: 0, max: 0, final: 0 },
      queueWait: null,
    },
    conservation: {
      inSystemAtStart: 0,
      arrivals: 0,
      created: 0,
      completions: 0,
      scrapped: 0,
      consumed: 0,
      inSystemAtEnd: 0,
      balanced: true,
    },
    entityTypes: {},
    objects: {
      q: {
        kind: "queue",
        entered: 0,
        exited: 0,
        occupancy: { mean: 0, max: 0, final: 0 },
        timeInObject: null,
        states: null,
        utilization: null,
      },
    },
  };

  it("reads a result saved before dropping existed as zero dropped", () => {
    const r = ReplicationResult.parse(stored);
    expect(r.system.dropped).toBe(0);
    expect(r.conservation.dropped).toBe(0);
    expect(r.objects["q" as keyof typeof r.objects]?.dropped).toBe(0);
  });
});
