import { describe, expect, it } from "vitest";
import { run, sirAgents } from "./models.ts";

// The SIR-against-mean-field and Schelling references run on the bundled samples
// (packages/fixtures/test/model-samples.test.ts).

describe("determinism", () => {
  it("repeats a run bit for bit from its seed and differs with another seed", () => {
    const model = sirAgents(300, 5, 0.3, 0.1, 60);
    const a = run(model, 7);
    const b = run(model, 7);
    expect(b).toEqual(a);
    expect(run(model, 8).hash).not.toBe(a.hash);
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
