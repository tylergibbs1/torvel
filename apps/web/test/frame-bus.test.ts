import { describe, expect, it } from "vitest";
import { type EntityLive, objectId, type RunFrame } from "../src/data/types.ts";
import { blendFactor, edgeT, placeToken, sampleFrames } from "../src/state/frame-bus.ts";

const frame = (
  entities: EntityLive[],
  status: Exclude<RunFrame["status"], "failed"> = "running",
): RunFrame => ({
  status,
  time: 0,
  horizon: 28_800,
  warmup: 0,
  speed: 100,
  events: 0,
  blocks: {},
  entities,
  kpis: {
    throughputPerHour: 0,
    wip: 0,
    meanCycleTimeMin: null,
    utilization: 0,
    completed: 0,
    arrived: 0,
  },
});
const onEdge = (id: number, connection: string, t: number): EntityLive => ({
  id,
  rework: false,
  placement: { at: "edge", connection, t },
});
const onBlock = (id: number, block: string, slot = 0): EntityLive => ({
  id,
  rework: false,
  placement: { at: "block", block: objectId(block), slot },
});

describe("blendFactor", () => {
  it("runs from 0 to 1 over one snapshot interval and clamps", () => {
    expect(blendFactor({ prevAt: 0, currAt: 40, now: 40, running: true })).toBe(0);
    expect(blendFactor({ prevAt: 0, currAt: 40, now: 60, running: true })).toBe(0.5);
    expect(blendFactor({ prevAt: 0, currAt: 40, now: 500, running: true })).toBe(1);
  });
  it("snaps when the run is not running", () => {
    expect(blendFactor({ prevAt: 0, currAt: 40, now: 40, running: false })).toBe(1);
  });
});

describe("sampleFrames", () => {
  it("lerps along the same connection and snaps across a change", () => {
    const prev = frame([onEdge(1, "c1", 0.2), onEdge(2, "c1", 0.9)]);
    const curr = frame([onEdge(1, "c1", 0.4), onEdge(2, "c2", 0.1), onEdge(3, "c1", 0)]);
    const s = sampleFrames(prev, curr, 0.5);
    const t = (id: number) => {
      const tok = s.tokens.find((x) => x.entity.id === id);
      return tok ? edgeT(tok) : null;
    };
    expect(t(1)).toBeCloseTo(0.3);
    expect(t(2)).toBe(0.1);
    expect(t(3)).toBe(0);
    expect(s.onEdge.get("c1")?.map((x) => x.entity.id)).toEqual([1, 3]);
    expect(s.onEdge.get("c2")?.map((x) => x.entity.id)).toEqual([2]);
  });

  it("blends positions when an entity moves between places", () => {
    const s = sampleFrames(frame([onBlock(1, "a")]), frame([onBlock(1, "b")]), 0.25);
    const tok = s.tokens[0];
    if (!tok) throw new Error("no token");
    const x = placeToken<number>(
      tok,
      (p) => (p.at === "block" && p.block === "a" ? 0 : 100),
      (a, b, k) => a + (b - a) * k,
    );
    expect(x).toBe(25);
  });

  it("is empty without a frame", () => {
    expect(sampleFrames(null, null, 1).tokens).toEqual([]);
  });
});
