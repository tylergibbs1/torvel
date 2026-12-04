import { Layout, MotionStore, Project } from "@torvel/contracts";
import { createSimulation, DEFAULT_HISTORY, DEFAULT_MOTION } from "@torvel/engine";
import { compile } from "@torvel/model";
import { describe, expect, it } from "vitest";
import { fleetRedirect } from "../src/reference/fleets.ts";
import { walkAlongAisle, walkToWorkAndBack } from "../src/reference/walking.ts";
import { walkingPreemptionWait } from "../src/reference/walking-preemption.ts";

function motionOf(fixture: typeof walkToWorkAndBack, toMs: number) {
  if (fixture.kind !== "deterministic") throw new Error("deterministic fixture expected");
  const compiled = compile(Project.parse(fixture.project), {
    layout: Layout.parse(fixture.layout),
  });
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.issues));
  const sim = createSimulation(compiled.engineModel, {
    seed: 1,
    horizon: 1_200_000,
    warmup: 0,
    history: DEFAULT_HISTORY,
    motion: DEFAULT_MOTION,
  });
  sim.advanceTo(toMs);
  return sim.motion({ fromMs: 0 });
}

function walkRows(fixture: typeof walkToWorkAndBack, toMs: number) {
  const w = motionOf(fixture, toMs).walks;
  if (!w) throw new Error("no walks");
  return w.id.map((_, i) => [
    w.places[w.from[i] as number],
    w.places[w.to[i] as number],
    w.startMs[i],
    w.endMs[i],
  ]);
}

describe("walks in the motion log", () => {
  it("lists every walk of a unit, there and back, whole from when it starts", () => {
    expect(walkRows(walkToWorkAndBack, 1_200_000)).toEqual([
      ["op", "station", 0, 60_000],
      ["station", "op", 180_000, 240_000],
      ["op", "station", 600_000, 660_000],
      ["station", "op", 780_000, 840_000],
    ]);
  });

  it("sends a preempted unit from the job it was taken at to the preempting one", () => {
    expect(walkRows(walkingPreemptionWait, 400_000)).toEqual([
      ["op", "take_low", 0, 30_000],
      ["take_low", "take_high", 50_000, 90_000],
      ["take_high", "op", 110_000, 160_000],
      ["op", "take_low", 160_000, 190_000],
      ["take_low", "op", 270_000, 300_000],
    ]);
  });

  it("says where a unit is at any time, merging windows read while it walks", () => {
    const store = new MotionStore();
    store.merge(motionOf(walkAlongAisle, 100_000));
    store.merge(motionOf(walkAlongAisle, 400_000));
    expect(store.walks.at(84_000)).toEqual([
      { pool: "op", from: "op", to: "station", progress: 0.5 },
    ]);
    expect(store.walks.at(200_000)).toEqual([]);
    expect(store.walks.at(344_000)).toEqual([
      { pool: "op", from: "station", to: "op", progress: 0.5 },
    ]);
  });
});

describe("a vehicle sent elsewhere on its way home", () => {
  it("cuts its walk home where it stopped and walks on from there", () => {
    const w = motionOf(fleetRedirect, 70_000).walks;
    if (!w?.fromShare || !w.toShare) throw new Error("no partial walks");
    const share = (x: number | undefined) => Number((x ?? -1).toFixed(6));
    const rows = w.id.map((_, i) => [
      w.places[w.from[i] as number],
      w.places[w.to[i] as number],
      w.startMs[i],
      w.endMs[i],
      share(w.fromShare?.[i]),
      share(w.toShare?.[i]),
    ]);
    // Home, 30 m from D1, braked to rest 9.9 m along at 40.05 s; then the last 0.1 m of D1-P2.
    expect(rows).toEqual([
      ["fleet", "p1", 0, 10_050, 0, 1],
      ["p1", "d1", 10_050, 30_100, 0, 1],
      ["d1", "fleet", 30_100, 40_050, 0, 0.33],
      ["d1", "p2", 40_050, 40_200, 0.99, 1],
      ["p2", "d2", 40_200, 60_250, 0, 1],
      ["d2", "fleet", 60_250, 100_300, 0, 1],
    ]);
    const store = new MotionStore();
    store.merge(motionOf(fleetRedirect, 70_000));
    const [at] = store.walks.at(40_125);
    expect(at?.from).toBe("d1");
    expect(at?.progress).toBeCloseTo(0.995, 9);
  });
});
