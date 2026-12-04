import { compileSd, runSd, SdModel } from "@torvel/sd";
import { describe, expect, it } from "vitest";
import { run, schelling, segregation, sirAgents } from "./models.ts";

describe("determinism", () => {
  it("repeats a run bit for bit from its seed and differs with another seed", () => {
    const model = sirAgents(300, 5, 0.3, 0.1, 60);
    const a = run(model, 7);
    const b = run(model, 7);
    expect(b).toEqual(a);
    expect(run(model, 8).hash).not.toBe(a.hash);
  });
});

describe("SIR agents against the mean-field ODE", () => {
  // n = 1000, 10 infected, β = 0.3, γ = 0.1 (R0 = 3). The ODE limit is integrated with
  // the system dynamics engine (RK4, dt 1/16) using the agents' contact law S·I/(n − 1).
  const [n, i0, beta, gamma, stop] = [1000, 10, 0.3, 0.1, 160];
  const ode = (() => {
    const compiled = compileSd(
      SdModel.parse({
        time: { start: 0, stop, dt: 1 / 16, units: "day" },
        method: "rk4",
        stocks: [
          { name: "S", initial: n - i0, outflows: ["infection"] },
          { name: "I", initial: i0, inflows: ["infection"], outflows: ["recovery"] },
          { name: "R", initial: 0, inflows: ["recovery"] },
        ],
        flows: [
          { name: "infection", equation: `${beta} * S * I / ${n - 1}` },
          { name: "recovery", equation: `${gamma} * I` },
        ],
      }),
    );
    if (!compiled.ok) throw new Error(JSON.stringify(compiled.issues));
    const r = runSd(compiled.compiled, { every: 16 });
    if (!r.ok) throw new Error(JSON.stringify(r.issues));
    return r.result;
  })();

  it("matches the final size in expectation: |mean − ODE| within 3 standard errors + 1 % of n", () => {
    const reps = 20;
    const finals = Array.from(
      { length: reps },
      (_, k) => run(sirAgents(n, i0, beta, gamma, stop), 100 + k).final.person?.R as number,
    );
    const mean = finals.reduce((s, x) => s + x, 0) / reps;
    const sd = Math.sqrt(finals.reduce((s, x) => s + (x - mean) ** 2, 0) / (reps - 1));
    const se = sd / Math.sqrt(reps);
    const target = ode.final.R as number;
    // Hand check of the target: the final-size equation gives R∞ ≈ 0.940·n here.
    expect(target / n).toBeGreaterThan(0.93);
    expect(Math.abs(mean - target)).toBeLessThan(3 * se + 0.01 * n);
  });

  it("tracks the infected curve: the mean peak is within 10 % of the ODE peak", () => {
    const reps = 10;
    const peaks = Array.from({ length: reps }, (_, k) =>
      Math.max(...(run(sirAgents(n, i0, beta, gamma, stop), 200 + k).counts.person?.I ?? [])),
    );
    const mean = peaks.reduce((s, x) => s + x, 0) / reps;
    const odePeak = Math.max(...(ode.series.I ?? []));
    expect(Math.abs(mean - odePeak) / odePeak).toBeLessThan(0.1);
  });
});

describe("Schelling segregation", () => {
  it("turns a mixed grid segregated with a mild preference, and everyone ends happy", () => {
    // 30×30 wrapped grid, 405 + 405 residents (90 % full), threshold 30 %.
    // Random placement gives about 50 % like neighbours; Schelling's result is that a
    // mild 30 % preference ends well above 70 %.
    const side = 30;
    const before = run(schelling(side, 405, 0.3, 1), 3, true);
    const after = run(schelling(side, 405, 0.3, 60), 3, true);
    expect(segregation(before, side)).toBeLessThan(0.56);
    expect(segregation(after, side)).toBeGreaterThan(0.7);
    expect(after.final.resident?.unhappy).toBe(0);
  });
});

describe("environments", () => {
  const lonely = (environment: Parameters<typeof run>[0]["environment"], count: number) =>
    run(
      {
        time: { units: "day", stop: 1 },
        environment,
        agentTypes: [
          {
            name: "node",
            variables: { degree: 0 },
            states: ["a", "b"],
            initial: "a",
            transitions: [
              // Counts its neighbours by having each send it a message.
              {
                from: "a",
                to: "b",
                trigger: { kind: "timeout", after: 0 },
                actions: [{ kind: "send", message: "hi", to: "neighbors" }],
              },
              {
                from: "b",
                trigger: { kind: "message", message: "hi" },
                actions: [{ kind: "add", variable: "degree", value: 1 }],
              },
            ],
          },
        ],
        populations: [{ type: "node", count }],
      },
      5,
      true,
    ).agents?.map((a) => a.variables.degree as number) ?? [];

  it("gives every agent its expected number of neighbours", () => {
    expect(new Set(lonely({ kind: "network", graph: { kind: "ring", degree: 4 } }, 20))).toEqual(
      new Set([4]),
    );
    expect(new Set(lonely({ kind: "network", graph: { kind: "complete" } }, 6))).toEqual(
      new Set([5]),
    );
    // A full wrapped grid: 8 (Moore) or 4 (von Neumann) neighbours each.
    expect(new Set(lonely({ kind: "grid", columns: 5, rows: 4, wrap: true }, 20))).toEqual(
      new Set([8]),
    );
    expect(
      new Set(
        lonely({ kind: "grid", columns: 5, rows: 4, wrap: true, neighborhood: "vonNeumann" }, 20),
      ),
    ).toEqual(new Set([4]));
    // A full unwrapped 3×3 grid: corners 3, edges 5, centre 8 → total 4·3 + 4·5 + 8 = 40.
    expect(lonely({ kind: "grid", columns: 3, rows: 3 }, 9).reduce((s, d) => s + d, 0)).toBe(40);
  });

  it("builds random graphs with the stated average degree", () => {
    const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
    // Barabási–Albert: core of 3 (3 links) plus 2 links per later agent → 2·(3 + 2·197)/200.
    expect(
      mean(lonely({ kind: "network", graph: { kind: "scaleFree", links: 2 } }, 200)),
    ).toBeCloseTo((2 * (3 + 2 * 197)) / 200, 10);
    // Erdős–Rényi with mean degree 6 on 400 agents: within 0.5 of 6.
    expect(
      Math.abs(
        mean(lonely({ kind: "network", graph: { kind: "random", meanDegree: 6 } }, 400)) - 6,
      ),
    ).toBeLessThan(0.5);
    // Watts–Strogatz keeps the link count of its ring: mean degree exactly 4.
    expect(
      mean(lonely({ kind: "network", graph: { kind: "smallWorld", degree: 4, rewire: 0.2 } }, 100)),
    ).toBe(4);
    // Continuous: everyone within the radius of a tiny plane.
    expect(new Set(lonely({ kind: "continuous", width: 1, height: 1, radius: 2 }, 5))).toEqual(
      new Set([4]),
    );
  });
});
