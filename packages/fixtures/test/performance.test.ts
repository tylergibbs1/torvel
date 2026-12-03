import { Project } from "@unbuilt/contracts";
import { createSimulation } from "@unbuilt/engine";
import { compile } from "@unbuilt/model";
import { describe, expect, it } from "vitest";
import { chain, exponential, finite, PART, project, seconds, unbounded } from "../src/index.ts";

/** Five-station stochastic line with finite buffers; about 1M events over 65 000 s. */
function benchmarkProject() {
  const stations = [1, 2, 3, 4, 5];
  return Project.parse(
    project(
      "benchmark",
      {
        entityTypes: PART,
        objects: [
          {
            kind: "source",
            id: "src",
            name: "Src",
            entityType: "part",
            interarrival: exponential(1),
          },
          { kind: "queue", id: "q0", name: "Q0", capacity: unbounded },
          ...stations.flatMap((i) => [
            {
              kind: "processor" as const,
              id: `p${i}`,
              name: `P${i}`,
              processTime: exponential(0.8),
            },
            ...(i < 5
              ? [{ kind: "queue" as const, id: `q${i}`, name: `Q${i}`, capacity: finite(5) }]
              : []),
          ]),
          { kind: "sink", id: "exit", name: "Exit" },
        ],
        connections: chain(
          "src",
          "q0",
          "p1",
          "q1",
          "p2",
          "q2",
          "p3",
          "q3",
          "p4",
          "q4",
          "p5",
          "exit",
        ),
      },
      { horizon: seconds(65_000) },
    ),
  );
}

describe("performance smoke", () => {
  it("reports headless events per second on a ~1M event run", () => {
    const compiled = compile(benchmarkProject());
    if (!compiled.ok) throw new Error("compile failed");
    const sim = createSimulation(compiled.engineModel, { seed: 1, horizon: 65_000_000 });
    const t0 = performance.now();
    sim.runToHorizon();
    const ms = performance.now() - t0;
    const rate = sim.eventCount / (ms / 1000);
    console.info(
      `[perf] ${sim.eventCount.toLocaleString("en-US")} events in ${ms.toFixed(0)} ms = ` +
        `${Math.round(rate).toLocaleString("en-US")} events/s (PRD gate: 1M events <= 10 s)`,
    );
    expect(sim.eventCount).toBeGreaterThan(900_000);
    expect(sim.results().conservation.balanced).toBe(true);
  });
});
