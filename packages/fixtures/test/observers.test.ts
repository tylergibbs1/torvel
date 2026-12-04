import { Project, type ProjectInput, type ReplicationResult, type Trace } from "@torvel/contracts";
import { createSimulation } from "@torvel/engine";
import { planRun } from "@torvel/model";
import { describe, expect, it } from "vitest";
import { seconds } from "../src/dsl.ts";
import { mm1 } from "../src/reference/mm1.ts";
import { completedReplications, run } from "./helpers.ts";

// Datasets and user statistics only observe (docs/simulation-semantics.md, "Observers"): their
// totals are the trace's totals, their window statistics are the engine's own, and a run with
// them is the run without them.

type ModelInput = NonNullable<ProjectInput["model"]>;

function withObservers(
  model: ModelInput,
  observers: Pick<ModelInput, "datasets" | "statistics">,
  settings: Partial<ProjectInput["runSettings"]> = {},
): ProjectInput {
  return {
    ...mm1.project,
    model: { ...model, ...observers },
    runSettings: {
      ...mm1.project.runSettings,
      horizon: seconds(2000),
      warmup: seconds(0),
      replications: 2,
      trace: { kind: "bounded", maxEntries: 100_000 },
      ...settings,
    },
  };
}

const base = mm1.project.model as ModelInput;

const OBSERVERS: Pick<ModelInput, "datasets" | "statistics"> = {
  datasets: [
    { id: "done", name: "Completed", expr: "completed()", maxPoints: 5000 },
    { id: "arrived", name: "Arrived", expr: "arrivals()", maxPoints: 5000 },
    { id: "thin", name: "Completed, thinned", expr: "completed()", maxPoints: 10 },
    {
      id: "wip_every",
      name: "WIP each minute",
      expr: "wip()",
      sample: { kind: "interval", every: { value: 1, unit: "min" } },
    },
  ],
  statistics: [
    { kind: "level", id: "wip", name: "WIP", value: "wip()" },
    { kind: "tally", id: "exits", name: "Exit time", at: "exit", value: "now()" },
  ],
};

const countUpTo = (trace: Trace, kind: string, timeSeconds: number) =>
  trace.entries.filter((e) => e.kind === kind && e.timeMs <= Math.round(timeSeconds * 1000)).length;

function replications(p: ProjectInput): { result: ReplicationResult; trace: Trace }[] {
  return completedReplications(run(p)).map(({ result, trace }) => {
    if (trace === null || !trace.complete) throw new Error("trace incomplete");
    return { result, trace };
  });
}

describe("datasets against the trace", () => {
  const reps = replications(withObservers(base, OBSERVERS));

  it("a count dataset's final value and every point equal the trace's totals", () => {
    for (const { result, trace } of reps) {
      for (const [id, kind] of [
        ["done", "complete"],
        ["arrived", "arrive"],
        ["thin", "complete"],
      ] as const) {
        const d = result.datasets?.[id as keyof typeof result.datasets];
        if (d === undefined) throw new Error(`no dataset ${id}`);
        const total = trace.entries.filter((e) => e.kind === kind).length;
        expect(total).toBeGreaterThan(100);
        expect(d.final, `${id} final`).toBe(total);
        d.timesSeconds.forEach((t, i) => {
          expect(d.values[i], `${id} at ${t}`).toBe(countUpTo(trace, kind, t));
        });
      }
      expect(result.datasets?.["done" as never]).toMatchObject({ stride: 1 });
    }
  });

  it("thins to its cap with the points spread over the run, and keeps the exact final value", () => {
    for (const { result } of reps) {
      const full = result.datasets?.["done" as never];
      const thin = result.datasets?.["thin" as never];
      if (full === undefined || thin === undefined) throw new Error("no datasets");
      expect(thin.timesSeconds.length).toBeLessThanOrEqual(10);
      expect(thin.stride).toBeGreaterThan(1);
      expect(thin.samples).toBe(full.samples);
      // Every kept point is a point of the full series, every stride-th one.
      thin.timesSeconds.forEach((t, i) => {
        expect(full.timesSeconds[i * thin.stride]).toBe(t);
      });
      expect(thin.timesSeconds.at(-1)).toBeGreaterThan(1000);
      expect(thin.final).toBe(full.final);
    }
  });

  it("samples on an interval from time 0, the value in force then", () => {
    for (const { result } of reps) {
      const d = result.datasets?.["wip_every" as never];
      expect(d?.timesSeconds).toEqual(Array.from({ length: 34 }, (_, i) => i * 60));
    }
  });
});

describe("user statistics against the engine's own metrics", () => {
  for (const warmup of [0, 300]) {
    it(`a time-weighted level and a tally match WIP and completions (warm-up ${warmup} s)`, () => {
      const reps = replications(withObservers(base, OBSERVERS, { warmup: seconds(warmup) }));
      for (const { result } of reps) {
        const wip = result.statistics?.["wip" as never];
        const exits = result.statistics?.["exits" as never];
        if (wip?.kind !== "level" || exits?.kind !== "tally") throw new Error("missing");
        expect(wip.mean).toBeCloseTo(result.system.wip.mean ?? Number.NaN, 9);
        expect(wip.max).toBe(result.system.wip.max);
        expect(wip.final).toBe(result.system.wip.final);
        expect(exits.count).toBe(result.system.completions);
        expect(exits.min).toBeGreaterThanOrEqual(warmup);
      }
    });
  }
});

describe("observing changes nothing", () => {
  it("gives the same trace and metrics with and without datasets and statistics", () => {
    for (const warmup of [0, 300]) {
      const settings = { warmup: seconds(warmup) };
      const plain = replications(withObservers(base, {}, settings));
      const observed = replications(withObservers(base, OBSERVERS, settings));
      expect(observed.length).toBe(plain.length);
      observed.forEach(({ result, trace }, i) => {
        const { datasets: _d, statistics: _s, ...rest } = result;
        expect(rest).toEqual(plain[i]?.result);
        expect(trace).toEqual(plain[i]?.trace);
      });
    }
  });
});

describe("observers read mid-run", () => {
  const project = withObservers(base, OBSERVERS, { warmup: seconds(300) });
  const planned = planRun(Project.parse(project));
  if (!planned.ok) throw new Error(JSON.stringify(planned.issues));
  const { horizon, warmup } = planned.plan.settings;
  const start = () =>
    createSimulation(planned.plan.engineModel, {
      seed: 11,
      horizon,
      warmup,
      history: { capacity: 4096 },
    });

  it("record the same run whether or not anyone reads them as it goes", () => {
    const quiet = start();
    while (quiet.step());
    const watched = start();
    let reads = 0;
    while (watched.step()) {
      if (watched.now % 7 === 0 || reads % 50 === 0) {
        watched.history({ fromMs: 0 });
        watched.snapshot();
      }
      reads++;
    }
    expect(watched.results()).toEqual(quiet.results());
  });

  it("give the points the finished run keeps, and statistics only after the warm-up", () => {
    const sim = start();
    const early = sim.snapshot();
    expect(early.statistics).toBeUndefined();
    while (sim.step());
    const history = sim.history({ fromMs: 0 });
    const result = sim.results();
    for (const id of ["done", "wip_every"]) {
      const kept = result.datasets?.[id as never];
      const read = history.datasets?.[id as never];
      expect(read?.t).toEqual(kept?.timesSeconds.map((s) => Math.round(s * 1000)));
      expect(read?.v).toEqual(kept?.values);
    }
    expect(sim.snapshot().statistics?.["wip" as never]).toEqual(
      result.statistics?.["wip" as never],
    );
  });
});
