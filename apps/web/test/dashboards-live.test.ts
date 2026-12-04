import { type Actor, createSession } from "@torvel/commands";
import { RunHistory, SimSnapshot } from "@torvel/contracts";
import { describe, expect, it } from "vitest";
import type { RunFrame } from "../src/data/types.ts";
import { liveAnalysis } from "../src/workspace/results/dashboards/live.ts";

// The run under way, as dashboards draw it at the timeline's playhead.

const GUI: Actor = { kind: "gui" };

async function call(s: ReturnType<typeof createSession>, name: string, input: unknown) {
  const r = await s.dispatch(name, input, GUI);
  if (!r.ok) throw new Error(`${name}: ${r.error.message}`);
  return r.output as Record<string, unknown>;
}

async function playbackAt(ms: number) {
  const s = createSession();
  await call(s, "sample.open", { name: "production-line" });
  const edits: [string, Record<string, unknown>][] = [
    [
      "results.dataset_set",
      {
        dataset: {
          id: "raw",
          name: "Raw queue",
          expr: 'contents("q_raw")',
          sample: { kind: "interval", every: { value: 10, unit: "min" } },
        },
      },
    ],
    [
      "results.statistic_set",
      { statistic: { kind: "level", id: "waiting", name: "Waiting", value: 'contents("q_raw")' } },
    ],
  ];
  for (const [name, input] of edits) {
    const { revision } = await call(s, "project.info", {});
    await call(s, name, { ...input, expectedRevision: revision });
  }
  const { jobId } = await call(s, "simulation.start", { mode: "interactive", seed: 5 });
  const advanced = await call(s, "simulation.advance", { jobId, toMs: ms });
  const snapshot = SimSnapshot.parse(advanced.snapshot);
  const history = RunHistory.parse(await call(s, "simulation.history", { jobId, fromMs: 0 }));
  return { history, snapshot };
}

const frameAt = (timeMs: number, statistics: SimSnapshot["statistics"]): RunFrame =>
  ({
    time: timeMs / 1000,
    horizon: 168 * 3600,
    kpis: {
      throughputPerHour: 30,
      wip: 4,
      meanCycleTimeMin: null,
      utilization: 0.5,
      completed: 60,
      arrived: 64,
    },
    ...(statistics === undefined ? {} : { statistics }),
  }) as unknown as RunFrame;

describe("dashboards on the run under way", () => {
  it("cut datasets at the playhead and take figures from the frame drawn there", async () => {
    // The sample's warm-up is 24 h: statistics are reported after it.
    const { history, snapshot } = await playbackAt(26 * 3_600_000);
    expect(snapshot.statistics?.["waiting" as never]).toBeDefined();
    const frame = frameAt(snapshot.timeMs, snapshot.statistics);

    const end = liveAnalysis(history, frame, 26 * 3_600_000);
    expect(end?.live).toEqual({ atSeconds: 26 * 3600, horizonSeconds: 168 * 3600 });
    expect(end?.datasets.raw?.[0]?.timesSeconds).toHaveLength(26 * 6);
    expect(end?.metrics["system.throughputPerHour"]).toMatchObject({
      kind: "insufficient",
      mean: 30,
    });
    const waiting = snapshot.statistics?.["waiting" as never] as { mean: number } | undefined;
    expect(end?.metrics["statistic.waiting.mean"]).toMatchObject({ mean: waiting?.mean });
    // Metrics only the finished run knows are absent, not guessed.
    expect(end?.metrics["system.wipMean"]).toBeUndefined();

    // A seek back draws the same history only up to the new playhead.
    const back = liveAnalysis(history, frame, 25 * 3_600_000);
    expect(back?.datasets.raw?.[0]?.timesSeconds).toHaveLength(25 * 6 + 1);
    expect(back?.datasets.raw?.[0]?.timesSeconds.at(-1)).toBe(25 * 3600);
  });

  it("draws nothing without a run", () => {
    expect(liveAnalysis(null, null, null)).toBeNull();
  });
});
