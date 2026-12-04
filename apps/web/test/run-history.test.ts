import { type Actor, createSession, type Session } from "@torvel/commands";
import { HISTORY_STATES, laneTotals, RunHistory, systemTotals } from "@torvel/contracts";
import { describe, expect, it } from "vitest";
import {
  kpiTrend,
  laneColumns,
  laneStats,
  RunHistoryBuffer,
  valueAt,
} from "../src/data/history/run-history.ts";

const GUI: Actor = { kind: "gui" };

async function call(s: Session, name: string, input: unknown): Promise<unknown> {
  const r = await s.dispatch(name, input, GUI);
  if (!r.ok) throw new Error(`${name}: ${r.error.message}`);
  return r.output;
}

/** A production-line playback, and its history read as the server pushes it: from a cursor. */
async function playback(datasets: readonly Record<string, unknown>[] = []) {
  const s = createSession();
  await call(s, "sample.open", { name: "production-line" });
  for (const dataset of datasets) {
    const { revision } = (await call(s, "project.info", {})) as { revision: number };
    await call(s, "results.dataset_set", { dataset, expectedRevision: revision });
  }
  const { jobId } = (await call(s, "simulation.start", { mode: "interactive", seed: 5 })) as {
    jobId: string;
  };
  let cursor = 0;
  return {
    advance: (toMs: number) => call(s, "simulation.advance", { jobId, toMs }),
    chunk: async () => {
      const h = RunHistory.parse(await call(s, "simulation.history", { jobId, fromMs: cursor }));
      cursor = h.toMs;
      return h;
    },
    full: async (maxSegments?: number) =>
      RunHistory.parse(
        await call(s, "simulation.history", {
          jobId,
          ...(maxSegments === undefined ? {} : { maxSegments }),
        }),
      ),
  };
}

describe("RunHistoryBuffer", () => {
  it("splices pushed chunks into exactly what one full read returns", async () => {
    const p = await playback();
    const buffer = new RunHistoryBuffer();
    for (const t of [0, 90_000, 600_000, 601_000, 3_600_000, 4 * 3_600_000, 8 * 3_600_000]) {
      await p.advance(t);
      buffer.apply(await p.chunk());
    }
    const full = await p.full();
    expect(buffer.current?.nowMs).toBe(full.nowMs);
    expect(buffer.current?.system).toEqual(full.system);
    expect(buffer.current?.objects).toEqual(full.objects);
  });

  it("splices datasets so they match one full read, from any cursor", async () => {
    const p = await playback([
      { id: "raw", name: "Raw queue", expr: 'contents("q_raw")', maxPoints: 5000 },
      {
        id: "wip_each",
        name: "WIP each 10 min",
        expr: "wip()",
        sample: { kind: "interval", every: { value: 10, unit: "min" } },
      },
    ]);
    const buffer = new RunHistoryBuffer();
    for (const t of [0, 90_000, 600_000, 601_000, 3_600_000, 4 * 3_600_000, 8 * 3_600_000]) {
      await p.advance(t);
      buffer.apply(await p.chunk());
    }
    const full = await p.full();
    expect(Object.keys(full.datasets ?? {})).toEqual(["raw", "wip_each"]);
    expect(buffer.current?.datasets).toEqual(full.datasets);
    expect(full.datasets?.["wip_each" as never]?.t).toHaveLength(48);
  });

  it("goes up a version on every change and empties on clear", async () => {
    const p = await playback();
    const buffer = new RunHistoryBuffer();
    await p.advance(60_000);
    buffer.apply(await p.chunk());
    const v = buffer.version;
    buffer.clear();
    expect(buffer.current).toBeNull();
    expect(buffer.version).toBe(v + 1);
  });
});

describe("history windows", () => {
  it("cuts a lane into columns whose totals are the lane's exact totals", async () => {
    const p = await playback();
    await p.advance(8 * 3_600_000);
    const h = await p.full(50);
    for (const lane of Object.values(h.objects)) {
      const columns = laneColumns(lane, h.nowMs, { fromMs: 0, toMs: h.nowMs, columns: 37 });
      expect(columns).toHaveLength(37);
      const exact = laneTotals(lane, h.nowMs);
      HISTORY_STATES.forEach((_, k) => {
        const sum = columns.reduce((acc, c) => acc + (c.stateMs[k] ?? 0), 0);
        expect(sum).toBeCloseTo(exact.stateMs[k] ?? 0, 3);
      });
      const area = columns.reduce((acc, c) => acc + c.occupancyMean * (c.endMs - c.startMs), 0);
      expect(area).toBeCloseTo(exact.occupancyArea, 0);
    }
  });

  it("answers the state at a time and the stats after warm-up", async () => {
    const p = await playback();
    await p.advance(3_600_000);
    const h = await p.full();
    const [id, lane] = Object.entries(h.objects).find(([, l]) => l.kind === "processor") ?? [];
    if (!lane || !id) throw new Error("no processor lane");
    const at = valueAt(lane, 1_800_000);
    expect(at?.exact).toBe(true);
    const stats = laneStats(lane, h.nowMs, 600_000, 3_600_000);
    expect(stats.stateMs.reduce((a, b) => a + b, 0)).toBeCloseTo(3_000_000, 3);
    expect(valueAt(lane, -1)).toBeNull();
  });
});

describe("KPI trend from history", () => {
  it("adds up to the run's completions and covers the whole run", async () => {
    const p = await playback();
    await p.advance(8 * 3_600_000);
    const h = await p.full();
    const trend = kpiTrend(h, 16);
    expect(trend.times).toHaveLength(16);
    expect(trend.times.at(-1)).toBeCloseTo(8 * 3600);
    const width = h.nowMs / 16;
    const completed = trend.series.throughputPerHour.reduce(
      (a, x) => a + (x * width) / 3_600_000,
      0,
    );
    expect(completed).toBeCloseTo(systemTotals(h.system, h.nowMs).completed, 6);
    const wipMean = trend.series.wip.reduce((a, b) => a + b, 0) / 16;
    expect(wipMean).toBeCloseTo(systemTotals(h.system, h.nowMs).wipArea / h.nowMs, 6);
    for (const u of trend.series.utilization) {
      expect(u).toBeGreaterThanOrEqual(0);
      expect(u).toBeLessThanOrEqual(1 + 1e-9);
    }
  });
});
