import { Project, type ProjectInput } from "@torvel/contracts";
import { runReplication } from "@torvel/engine";
import { planRun } from "@torvel/model";
import { describe, expect, it } from "vitest";
import { HybridModel, type HybridModelInput, prepareHybrid, runHybridModel } from "../src/index.ts";

const PART = [{ id: "part", name: "Part" }];
const constant = (value: number, unit: "min" | "h") => ({ kind: "constant", value, unit }) as const;
const link = (from: string, to: string) => ({ id: `c_${from}_${to}`, from, to });

/** A source feeding a fixed delay feeding a sink, run for `hours`. */
function line(hours: number, every: number, stay: number, unit: "min" | "h"): ProjectInput {
  return {
    schemaVersion: 1,
    name: "line",
    model: {
      entityTypes: PART,
      objects: [
        {
          kind: "source",
          id: "src",
          name: "Orders",
          entityType: "part",
          interarrival: constant(every, unit),
        },
        {
          kind: "delay",
          id: "work",
          name: "Work",
          duration: constant(stay, unit),
          capacity: { kind: "unbounded" },
        },
        { kind: "sink", id: "out", name: "Done" },
      ],
      connections: [link("src", "work"), link("work", "out")],
    },
    runSettings: { horizon: { value: hours, unit: "h" } },
  };
}

function plan(input: ProjectInput) {
  const planned = planRun(Project.parse(input));
  if (!planned.ok) throw new Error(JSON.stringify(planned.issues));
  return planned.plan;
}

function hybrid(project: ProjectInput, input: HybridModelInput, seed = 1, agents = false) {
  const p = plan(project);
  const prepared = prepareHybrid(HybridModel.parse(input), p.engineModel, p.settings.horizon);
  if (!prepared.ok) throw new Error(JSON.stringify(prepared.issues));
  return runHybridModel(prepared.prepared, { seed, horizon: p.settings.horizon, agents });
}

describe("a process model alone on the hybrid clock", () => {
  it("gives exactly the engine's own result", () => {
    // A Poisson source into an exponential server: every number must match bit for bit.
    const project: ProjectInput = {
      ...line(50, 6, 5, "min"),
      model: {
        entityTypes: PART,
        objects: [
          {
            kind: "source",
            id: "src",
            name: "Orders",
            entityType: "part",
            interarrival: { kind: "exponential", mean: 6, unit: "min" },
          },
          { kind: "queue", id: "q", name: "Queue", capacity: { kind: "unbounded" } },
          {
            kind: "processor",
            id: "srv",
            name: "Server",
            processTime: { kind: "exponential", mean: 5, unit: "min" },
          },
          { kind: "sink", id: "out", name: "Done" },
        ],
        connections: [link("src", "q"), link("q", "srv"), link("srv", "out")],
      },
    };
    const p = plan(project);
    for (const seed of [1, 2, 3]) {
      const alone = runReplication(p.engineModel, { seed, horizon: p.settings.horizon });
      if (alone.status !== "completed") throw new Error(alone.status);
      const mixed = hybrid(project, {}, seed);
      expect(mixed.process).toEqual(alone.result);
      expect(mixed.sd).toBeNull();
      expect(mixed.abm).toBeNull();
    }
  });
});

describe("system dynamics driving the process", () => {
  // Demand (orders per hour) is a stock that grows by 5 per hour each hour, from 10.
  // Euler with dt = 1 h holds λ = 10 + 5k over hour k, so the expected arrivals in 8 h
  // are Σ_{k=0}^{7} (10 + 5k) = 80 + 5·28 = 220 (the integral of the continuous ramp
  // would be 240; the held rate is what the run promises, docs/hybrid-time.md).
  const demand: HybridModelInput = {
    sd: {
      time: { start: 0, stop: 8, dt: 1, units: "hour" },
      stocks: [{ name: "Demand", initial: 10, inflows: ["growth"] }],
      flows: [{ name: "growth", equation: "5" }],
    },
    couplings: [{ kind: "arrivals", source: "src", rate: "Demand" }],
  };

  it("creates Poisson arrivals at the held rate: mean count within 3 standard errors of 220", () => {
    const project = line(8, 1, 1, "min");
    const counts = Array.from({ length: 40 }, (_, k) => {
      const r = hybrid(project, demand, 500 + k);
      expect(r.process.system.arrivals).toBe(r.driven.src);
      return r.driven.src as number;
    });
    const mean = counts.reduce((s, x) => s + x, 0) / counts.length;
    const variance = counts.reduce((s, x) => s + (x - mean) ** 2, 0) / (counts.length - 1);
    // A Poisson count's variance equals its mean: 220 here, within sampling error.
    expect(Math.abs(mean - 220)).toBeLessThan(3 * Math.sqrt(variance / counts.length));
    expect(variance / 220).toBeGreaterThan(0.6);
    expect(variance / 220).toBeLessThan(1.5);
  });

  it("is deterministic per seed", () => {
    const project = line(8, 1, 1, "min");
    expect(hybrid(project, demand, 9)).toEqual(hybrid(project, demand, 9));
    expect(hybrid(project, demand, 9).driven).not.toEqual(hybrid(project, demand, 10).driven);
  });
});

describe("process measures feeding system dynamics", () => {
  it("feeds the WIP held just before each step, as hand-calculated", () => {
    // Parts arrive every 10 min from t = 0 and stay 25 min. Just before each whole hour
    // the parts that arrived 10 and 20 min earlier are inside: WIP = 2 (0 at t = 0).
    // Seen accumulates the held WIP with Euler, dt = 1 h: Seen(4 h) = 0 + 2 + 2 + 2 = 6.
    const r = hybrid(line(4, 10, 25, "min"), {
      sd: {
        time: { start: 0, stop: 4, dt: 1, units: "hour" },
        stocks: [{ name: "Seen", initial: 0, inflows: ["seeing"] }],
        flows: [{ name: "seeing", equation: "wip" }],
        parameters: [{ name: "wip", value: 0 }],
      },
      couplings: [{ kind: "measure", measure: { kind: "wip" }, parameter: "wip" }],
    });
    expect(r.sd?.series.wip).toEqual([0, 2, 2, 2, 2]);
    expect(r.sd?.final.Seen).toBe(6);
  });

  it("feeds completions per time unit over the step that ended", () => {
    // One part every 10 min, staying 25 min: completions at 25, 35, 45, 55 min in hour 1
    // (4 per hour), then 6 per hour. Done accumulates the rate: 0 + 4 + 6 = 10 at 3 h.
    const r = hybrid(line(3, 10, 25, "min"), {
      sd: {
        time: { start: 0, stop: 3, dt: 1, units: "hour" },
        stocks: [{ name: "Done", initial: 0, inflows: ["finishing"] }],
        flows: [{ name: "finishing", equation: "rate" }],
        parameters: [{ name: "rate", value: 0 }],
      },
      couplings: [{ kind: "measure", measure: { kind: "completionRate" }, parameter: "rate" }],
    });
    expect(r.sd?.series.rate).toEqual([0, 4, 6, 6]);
    expect(r.sd?.final.Done).toBe(10);
  });
});

describe("agents owning process entities", () => {
  it("releases jobs, hears when they finish, and keeps the books, as hand-calculated", () => {
    // Three workers each release a job, wait for it (a fixed 2 h), and release the next
    // at once. Over 10 h each releases at 0, 2, 4, 6, 8 (5 jobs) and hears back at 2, 4,
    // 6, 8 (the job finishing at 10 h is at the horizon, so it does not run).
    const project = line(10, 1, 2, "h");
    const r = hybrid(project, {
      abm: {
        time: { units: "hour", stop: 10 },
        agentTypes: [
          {
            name: "worker",
            states: ["idle", "waiting"],
            initial: "idle",
            transitions: [
              {
                from: "idle",
                to: "waiting",
                trigger: { kind: "timeout", after: 0 },
                actions: [{ kind: "release", source: "src", onComplete: "done" }],
              },
              { from: "waiting", to: "idle", trigger: { kind: "message", message: "done" } },
            ],
          },
        ],
        populations: [{ type: "worker", count: 3 }],
      },
      couplings: [{ kind: "agentSource", source: "src" }],
    });
    expect(r.driven.src).toBe(15);
    expect(r.process.system.arrivals).toBe(15);
    expect(r.process.system.completions).toBe(12);
    expect(r.abm?.transitions).toBe(27);
    expect(r.abm?.final.worker).toEqual({ idle: 0, waiting: 3 });
    expect(r.abm?.timeInState.worker).toEqual({ idle: 0, waiting: 30 });
    expect(r.abm?.messages).toEqual({ sent: 12, delivered: 12, dropped: 0 });
  });
});

describe("checks", () => {
  it("names every coupling and time problem with its path", () => {
    const p = plan(line(8, 1, 1, "min"));
    const prepared = prepareHybrid(
      HybridModel.parse({
        sd: {
          time: { start: 0, stop: 4, dt: 1, units: "hour" },
          stocks: [{ name: "Demand", initial: 1 }],
          parameters: [{ name: "k", value: 0 }],
        },
        abm: {
          time: { units: "hour", stop: 8 },
          agentTypes: [
            {
              name: "w",
              states: ["a"],
              initial: "a",
              transitions: [
                {
                  from: "a",
                  trigger: { kind: "timeout", after: 1 },
                  actions: [{ kind: "release", source: "work" }],
                },
              ],
            },
          ],
          populations: [{ type: "w", count: 1 }],
        },
        couplings: [
          { kind: "arrivals", source: "nowhere", rate: "Demand" },
          { kind: "arrivals", source: "src", rate: "missing" },
          { kind: "measure", measure: { kind: "occupancy", object: "ghost" }, parameter: "Demand" },
          { kind: "agentSource", source: "src" },
        ],
      }),
      p.engineModel,
      p.settings.horizon,
    );
    expect(prepared.ok).toBe(false);
    if (prepared.ok) return;
    expect(prepared.issues.map((i) => [i.code, i.path])).toEqual([
      ["time", "sd.time.stop"],
      ["coupling", "couplings.0.source"],
      ["coupling", "couplings.1.rate"],
      ["coupling", "couplings.2.parameter"],
      ["coupling", "couplings.2.measure.object"],
      ["coupling", "couplings.3.source"],
      ["abm", "abm.agentTypes.w.transitions.0.actions.0"],
    ]);
  });
});
