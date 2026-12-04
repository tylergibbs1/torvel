import { describe, expect, it } from "vitest";
import { mmc, runStudy } from "./study-helpers.ts";

/**
 * Known-answer studies on M/M/c (arrivals 3/min, mean service 1 min). Erlang C, a = 3:
 * c = 4: P(wait) 0.509, Wq 30.6 s; c = 5: 0.236, 7.1 s; c = 6: 0.099, 2.0 s; c ≤ 3 is unstable.
 * Utilization a/c: 0.75, 0.6, 0.5. Bars were written before the first run and are not moved.
 */
const WAIT = { scope: "system", metric: "queueWaitMean" } as const;
const UTIL = { scope: "object", objectId: "service", metric: "utilizationCalendar" } as const;
const THROUGHPUT = { scope: "system", metric: "throughputPerHour" } as const;
const run = {
  name: "Known answer",
  horizon: { value: 8, unit: "h" },
  warmup: { value: 1, unit: "h" },
} as const;

describe("studies against known answers", () => {
  it("optimize finds the fewest servers that keep the mean wait under 15 s (c = 5) and KN selects it", async () => {
    // Bar: selection outcome "selected" and the selected point sets slots = 5.
    const res = await runStudy({
      ...run,
      replications: 5,
      factors: [
        {
          id: "slots",
          objectId: "service",
          path: ["capacity"],
          domain: { kind: "integer", min: 1, max: 10 },
        },
      ],
      method: {
        kind: "optimize",
        objective: { metric: UTIL, direction: "maximize" },
        constraints: [{ metric: WAIT, op: "<=", threshold: 15 }],
        maxPoints: 40,
        selection: { finalists: 3, indifferenceZone: 0.05 },
      },
    });
    const a = res.study?.analysis;
    if (a?.kind !== "optimize") throw new Error("not an optimize study");
    expect(a.selection.outcome).toBe("selected");
    const selected = a.points.find((p) => p.arm === a.selection.selected);
    expect(selected?.values).toEqual({ slots: 5 });
    expect(res.study?.statement).toMatch(/probability of correct selection at least 0\.95/);
  });

  it("calibrate recovers the arrival rate from throughput and flags a factor throughput cannot see", async () => {
    // Truth: interarrival 20 s gives 180 parts/h. Service mean in [30, 50] s with 4 slots stays
    // stable, so throughput carries no information about it.
    // Bar: 20 inside the interarrival 95% credible interval, interarrival identified, service not.
    const res = await runStudy({
      ...run,
      replications: 3,
      factors: [
        {
          id: "interarrival",
          objectId: "src",
          path: ["interarrival", "mean"],
          domain: { kind: "continuous", min: 16, max: 40 },
        },
        {
          id: "service",
          objectId: "service",
          path: ["processTime", "mean"],
          domain: { kind: "continuous", min: 30, max: 50 },
        },
      ],
      method: {
        kind: "calibrate",
        targets: [{ metric: THROUGHPUT, observed: 180 }],
        particles: 30,
        generations: 3,
      },
    });
    const a = res.study?.analysis;
    if (a?.kind !== "calibrate") throw new Error("not a calibrate study");
    const ia = a.posterior.find((p) => p.factor === "interarrival");
    const svc = a.posterior.find((p) => p.factor === "service");
    expect(ia?.q025).toBeLessThanOrEqual(20);
    expect(ia?.q975).toBeGreaterThanOrEqual(20);
    expect(ia?.identified).toBe(true);
    expect(svc?.identified).toBe(false);
  });

  it("Monte Carlo attributes most throughput spread to an uncertain arrival rate", async () => {
    // Bar: parameter share of throughput variance above 0.8 (the arrival rate spans 90 to 225/h,
    // while replication noise over 7 h is a few parts per hour).
    const res = await runStudy({
      ...run,
      replications: 3,
      factors: [
        {
          id: "interarrival",
          objectId: "src",
          path: ["interarrival", "mean"],
          domain: { kind: "continuous", min: 16, max: 40 },
          distribution: { kind: "triangular", mode: 20 },
        },
      ],
      method: { kind: "monteCarlo", samples: 30 },
      metrics: [THROUGHPUT],
    });
    const a = res.study?.analysis;
    if (a?.kind !== "monteCarlo") throw new Error("not a Monte Carlo study");
    expect(a.outputs[0]?.variance.parameterShare).toBeGreaterThan(0.8);
  });

  it("Morris ranks the service time above the arrival-side noise for queue wait", async () => {
    // Erlang C: with 5 slots, service 40 → 60 s raises Wq from 0.8 to 7.1 s; with 6 slots from
    // 0.2 to 2.0 s, so service's mean absolute effect is about 4 s. Slots 5 → 6 lowers Wq by 0.6 s
    // (service 40 s) to 5.1 s (60 s), about 2.5 s on average. Bar: service ranks 1, slots 2.
    const res = await runStudy(
      {
        ...run,
        replications: 3,
        factors: [
          {
            id: "service",
            objectId: "service",
            path: ["processTime", "mean"],
            domain: { kind: "continuous", min: 40, max: 60 },
          },
          {
            id: "slots",
            objectId: "service",
            path: ["capacity"],
            domain: { kind: "integer", min: 5, max: 6 },
          },
        ],
        method: { kind: "morris", trajectories: 6 },
        metrics: [WAIT],
      },
      mmc(),
    );
    const a = res.study?.analysis;
    if (a?.kind !== "morris") throw new Error("not a Morris study");
    const ranks = Object.fromEntries(a.effects[0]?.factors.map((f) => [f.factor, f.rank]) ?? []);
    expect(ranks).toEqual({ service: 1, slots: 2 });
  });
});
