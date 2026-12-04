import type { SimSnapshot } from "@torvel/contracts";
import { describe, expect, it } from "vitest";
import { sampleDocument } from "../../src/data/mock/sample-line.ts";
import { RunProjector } from "../../src/data/server/run-projector.ts";

const doc = sampleDocument();
const id = doc.order[0] as string;

const snapshot = (timeMs: number, state: "busy" | "offShift"): SimSnapshot =>
  ({
    timeMs,
    horizonMs: 3_600_000,
    warmupMs: 0,
    eventCount: timeMs,
    finished: false,
    objects: { [id]: { state, occupancy: 0, capacity: 1 } },
    entities: [],
  }) as unknown as SimSnapshot;

describe("RunProjector", () => {
  it("shows a station off shift as off shift, not idle, and times it separately", () => {
    const p = new RunProjector(doc, new Map());
    p.accept(snapshot(0, "busy"), 0);
    p.accept(snapshot(1000, "offShift"), 0);
    p.accept(snapshot(4000, "offShift"), 0);
    const block = p.frame({ status: "running" }, 1).blocks[id];
    expect(block?.state).toBe("offShift");
    expect(block?.stateTime.offShift).toBeCloseTo(0.75);
    expect(block?.stateTime.idle).toBe(0);
  });
});
