import { describe, expect, it } from "vitest";
import { RunFrameStream, shareFrame } from "../src/data/share-frame.ts";
import { objectId, type RunFrame } from "../src/data/types.ts";

const base: RunFrame = {
  status: "running",
  time: 10,
  horizon: 28_800,
  warmup: 0,
  speed: 100,
  events: 5,
  blocks: {
    a: {
      state: "busy",
      contents: 1,
      queued: 0,
      inUse: 1,
      capacity: 1,
      stateTime: { busy: 1, idle: 0, blocked: 0, starved: 0, down: 0, setup: 0, offShift: 0 },
      entered: 3,
    },
    b: {
      state: "idle",
      contents: 0,
      queued: 0,
      inUse: 0,
      capacity: null,
      stateTime: { busy: 0, idle: 1, blocked: 0, starved: 0, down: 0, setup: 0, offShift: 0 },
      entered: 0,
    },
  },
  entities: [
    { id: 1, rework: false, placement: { at: "edge", connection: "c1", t: 0.5 } },
    { id: 2, rework: false, placement: { at: "block", block: objectId("a"), slot: 0 } },
  ],
  kpis: {
    throughputPerHour: 0,
    wip: 2,
    meanCycleTimeMin: null,
    utilization: 0.5,
    completed: 0,
    arrived: 2,
  },
};

describe("shareFrame", () => {
  it("sees a change in every block field, a fluid level too", () => {
    // A tank's level once froze on screen: the comparison listed fields by hand and fluid was
    // added to BlockLive without it. Every field is now compared through a table of all keys.
    const fluid = { unit: "L" as const, amount: 2, capacity: 10, rate: 1, product: "w" };
    const prev = structuredClone(base);
    (prev.blocks.a as { fluid?: object }).fluid = fluid;
    const next = structuredClone(prev);
    (next.blocks.a as { fluid?: object }).fluid = { ...fluid, amount: 3 };
    expect(shareFrame(prev, next).blocks.a?.fluid?.amount).toBe(3);
    expect(shareFrame(prev, structuredClone(prev))).toBe(prev);
  });

  it("returns the previous frame itself when a server-like copy is equal", () => {
    expect(shareFrame(base, structuredClone(base))).toBe(base);
  });

  it("keeps unchanged blocks, entities and kpis and replaces only what changed", () => {
    const next = structuredClone(base);
    (next.blocks.a as { contents: number }).contents = 2;
    next.time = 11;
    const shared = shareFrame(base, next);
    expect(shared).not.toBe(base);
    expect(shared.time).toBe(11);
    expect(shared.blocks.b).toBe(base.blocks.b);
    expect(shared.blocks.a).not.toBe(base.blocks.a);
    expect(shared.blocks.a?.stateTime).toBe(base.blocks.a?.stateTime);
    expect(shared.kpis).toBe(base.kpis);
    expect(shared.entities).toBe(base.entities);
  });

  it("gives blocks a new identity when one is removed", () => {
    const next = structuredClone(base);
    delete (next.blocks as Record<string, unknown>).b;
    const shared = shareFrame(base, next);
    expect(shared.blocks).not.toBe(base.blocks);
    expect(shared.blocks.a).toBe(base.blocks.a);
    expect("b" in shared.blocks).toBe(false);
  });

  it("keeps unmoved entities when another one moves", () => {
    const next = structuredClone(base);
    next.entities = [
      { id: 1, rework: false, placement: { at: "edge", connection: "c1", t: 0.6 } },
      structuredClone(base.entities[1]) as RunFrame["entities"][number],
    ];
    const shared = shareFrame(base, next);
    expect(shared.entities).not.toBe(base.entities);
    expect(shared.entities[1]).toBe(base.entities[1]);
    expect(shared.entities[0]).not.toBe(base.entities[0]);
  });
});

describe("RunFrameStream", () => {
  it("does not notify for a frame equal to the last one", () => {
    const stream = new RunFrameStream();
    const seen: (RunFrame | null)[] = [];
    stream.subscribe((f) => seen.push(f));
    stream.emit(base);
    stream.emit(structuredClone(base));
    stream.emit(null);
    expect(seen).toEqual([null, base, null]);
  });
});
