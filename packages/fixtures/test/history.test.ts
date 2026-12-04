import {
  HISTORY_STATES,
  Layout,
  laneTotals,
  Project,
  type ProjectInput,
  RunHistory,
  systemTotals,
} from "@torvel/contracts";
import { createSimulation, type EngineModel } from "@torvel/engine";
import { planRun } from "@torvel/model";
import { describe, expect, it } from "vitest";
import { loadSample, REFERENCE_FIXTURES, SAMPLE_NAMES } from "../src/index.ts";

interface Case {
  readonly name: string;
  readonly model: EngineModel;
  readonly horizon: number;
  readonly warmup: number;
  readonly seed: number;
}

function plan(name: string, project: Project, layout?: Layout): Case {
  const planned = planRun(project, layout ? { layout } : {});
  if (!planned.ok) throw new Error(`${name}: ${planned.issues[0]?.message}`);
  const { horizon, warmup, seeds } = planned.plan.settings;
  return { name, model: planned.plan.engineModel, horizon, warmup, seed: seeds[0] ?? 1 };
}

const CASES: readonly Case[] = [
  ...REFERENCE_FIXTURES.map((f) =>
    plan(
      f.id,
      Project.parse(f.project as ProjectInput),
      f.layout ? Layout.parse(f.layout) : undefined,
    ),
  ),
  ...SAMPLE_NAMES.map((n) => plan(n, loadSample(n).project)),
];

const BIG = { capacity: 1 << 20 };

describe("state history", () => {
  it.each(CASES)("$name: recording it never changes results", (c) => {
    const plain = createSimulation(c.model, c);
    plain.runToHorizon();
    const recorded = createSimulation(c.model, { ...c, history: { capacity: 16 } });
    recorded.runToHorizon();
    expect(recorded.eventCount).toBe(plain.eventCount);
    expect(recorded.results()).toEqual(plain.results());
  });

  it.each(CASES)("$name: the last segment is the live state at every sampled time", (c) => {
    const sim = createSimulation(c.model, { ...c, history: BIG });
    const samples = 300;
    for (let s = 1; s <= samples; s++) {
      sim.advanceTo(Math.floor((c.horizon * s) / samples) - (s % 7));
      const snap = sim.snapshot();
      const h = sim.history({ fromMs: sim.now });
      for (const [id, o] of Object.entries(snap.objects)) {
        const lane = h.objects[id as keyof typeof h.objects];
        const last = (lane?.t.length ?? 0) - 1;
        expect(
          [HISTORY_STATES[lane?.state[last] ?? -1], lane?.occupancy[last]],
          `${id} at ${sim.now}`,
        ).toEqual([o.state, o.occupancy]);
      }
    }
  });

  it.each(CASES)("$name: per-state time and occupancy match the run's metrics", (c) => {
    for (const capacity of [BIG.capacity, 16]) {
      const sim = createSimulation(c.model, { ...c, warmup: 0, history: { capacity } });
      sim.runToHorizon();
      const result = sim.results();
      const h = RunHistory.parse(sim.history({ fromMs: 0 }));
      for (const [id, lane] of Object.entries(h.objects)) {
        if (capacity !== BIG.capacity) expect(lane.t.length).toBeLessThanOrEqual(capacity);
        const totals = laneTotals(lane, h.toMs);
        const m = result.objects[id as keyof typeof result.objects];
        expect(totals.stateMs.reduce((a, b) => a + b, 0)).toBe(c.horizon);
        expect(totals.occupancyArea / c.horizon, `${id} mean occupancy`).toBeCloseTo(
          m?.occupancy.mean ?? 0,
          9,
        );
        for (const [state, seconds] of Object.entries(m?.states ?? {})) {
          const k = HISTORY_STATES.indexOf(state as (typeof HISTORY_STATES)[number]);
          expect(totals.stateMs[k], `${id}.${state} (capacity ${capacity})`).toBeCloseTo(
            seconds * 1000,
            6,
          );
        }
      }
      const sys = systemTotals(h.system, h.toMs);
      expect(sys.arrived).toBe(result.system.arrivals);
      expect(sys.completed).toBe(result.system.completions);
      expect(sys.wipArea / c.horizon).toBeCloseTo(result.system.wip.mean ?? 0, 9);
    }
  });

  it("coarsens a window to maxSegments with exact totals", () => {
    const c = CASES.find((x) => x.name === "warehouse") as Case;
    const sim = createSimulation(c.model, { ...c, history: BIG });
    sim.advanceTo(c.horizon / 2);
    const full = sim.history({ fromMs: 0 });
    const coarse = RunHistory.parse(sim.history({ fromMs: 0, maxSegments: 40 }));
    expect(coarse.resolutionMs).toBeGreaterThan(0);
    for (const [id, lane] of Object.entries(coarse.objects)) {
      const exact = full.objects[id as keyof typeof full.objects];
      expect(lane.t.length).toBeLessThanOrEqual(40);
      const a = laneTotals(lane, coarse.toMs);
      const b = laneTotals(exact as typeof lane, full.toMs);
      a.stateMs.forEach((ms, k) => {
        expect(ms).toBeCloseTo(b.stateMs[k] ?? 0, 6);
      });
      expect(a.occupancyArea).toBeCloseTo(b.occupancyArea, 6);
      expect(a.occupancyMax).toBe(b.occupancyMax);
    }
    expect(coarse.system.completed.reduce((x, y) => x + y, 0)).toBe(
      full.system.completed.reduce((x, y) => x + y, 0),
    );
  });

  it("reads a window starting at the segment that contains its start", () => {
    const c = CASES.find((x) => x.name === "production-line") as Case;
    const sim = createSimulation(c.model, { ...c, history: BIG });
    sim.advanceTo(c.horizon / 4);
    const from = Math.floor(c.horizon / 8);
    const h = RunHistory.parse(sim.history({ fromMs: from, toMs: from + 3_600_000 }));
    expect(h.fromMs).toBeLessThanOrEqual(from);
    for (const lane of Object.values(h.objects)) {
      expect(lane.t[0]).toBeLessThanOrEqual(from);
      expect(lane.t.at(-1)).toBeLessThan(from + 3_600_000);
    }
    expect(() => sim.history({ fromMs: 10, toMs: 5 })).toThrow(/before fromMs/);
  });

  it("keeps its memory bound however long the run", () => {
    const c = CASES.find((x) => x.name === "warehouse") as Case;
    const sim = createSimulation(c.model, { ...c, history: { capacity: 64 } });
    sim.runToHorizon();
    const h = sim.history({ fromMs: 0 });
    const objects = Object.keys(h.objects).length;
    // Per segment: 34 bytes of fixed fields and one float64 of time per state.
    const segment = 34 + 8 * HISTORY_STATES.length;
    expect(sim.historyBytes).toBeLessThanOrEqual((objects + 1) * 64 * segment);
    expect(h.resolutionMs).toBeGreaterThanOrEqual(Math.ceil((4 * c.horizon) / 64));
    expect(() => createSimulation(c.model, { ...c, history: { capacity: 7 } })).toThrow(
      /even integer/,
    );
  });
});
