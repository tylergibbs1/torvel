import { describe, expect, it } from "vitest";
import { chain, constant, exponential, PART, project, seconds, unbounded } from "../src/index.ts";
import { completedReplications, run } from "./helpers.ts";

describe("probability routing", () => {
  it("splits flow in proportion to weights", () => {
    const out = run(
      project(
        "prob",
        {
          entityTypes: PART,
          objects: [
            {
              kind: "source",
              id: "src",
              name: "S",
              entityType: "part",
              interarrival: constant(1),
              maxArrivals: 20_000,
            },
            {
              kind: "router",
              id: "r",
              name: "R",
              rule: {
                kind: "probability",
                branches: [
                  { to: "a", weight: 7 },
                  { to: "b", weight: 3 },
                ],
              },
            },
            { kind: "sink", id: "a", name: "A" },
            { kind: "sink", id: "b", name: "B" },
          ],
          connections: [
            ...chain("src", "r"),
            { id: "c_ra", from: "r", to: "a" },
            { id: "c_rb", from: "r", to: "b" },
          ],
        },
        { horizon: seconds(30_000) },
      ),
    );
    const [rep] = completedReplications(out);
    const a = rep?.result.objects["a" as never]?.entered ?? 0;
    const n = 20_000;
    expect(Math.abs(a / n - 0.7)).toBeLessThan(4.5 * Math.sqrt((0.7 * 0.3) / n));
  });
});

describe("shortest-queue routing", () => {
  const station = (q: string, p: string) => [
    { kind: "queue" as const, id: q, name: q, capacity: unbounded },
    { kind: "processor" as const, id: p, name: p, processTime: exponential(1.6) },
  ];
  const twoStations = (rule: "shortestQueue" | "roundRobin") =>
    completedReplications(
      run(
        project(
          rule,
          {
            entityTypes: PART,
            objects: [
              {
                kind: "source",
                id: "src",
                name: "S",
                entityType: "part",
                interarrival: exponential(1),
              },
              { kind: "router", id: "r", name: "R", rule: { kind: rule, to: ["qa", "qb"] } },
              ...station("qa", "pa"),
              ...station("qb", "pb"),
              { kind: "sink", id: "exit", name: "Exit" },
            ],
            connections: [
              ...chain("src", "r"),
              { id: "c_rqa", from: "r", to: "qa" },
              { id: "c_rqb", from: "r", to: "qb" },
              ...chain("qa", "pa", "exit"),
              ...chain("qb", "pb", "exit"),
            ],
          },
          { horizon: seconds(20_000) },
        ),
      ),
    )[0]?.result;

  // Join-shortest-queue approaches M/M/2 (Wq ~ 2.8 s here); round robin gives each station Erlang-2 arrivals (Wq ~ 4.4 s).
  it("shares work between identical stations and cuts waiting versus round robin", () => {
    const sq = twoStations("shortestQueue");
    const rr = twoStations("roundRobin");
    const a = sq?.objects["pa" as never]?.exited ?? 0;
    const b = sq?.objects["pb" as never]?.exited ?? 0;
    expect(a + b).toBeGreaterThan(15_000);
    // Ties go to the first listed target, so A carries somewhat more of the work.
    expect(Math.abs(a - b) / (a + b)).toBeLessThan(0.1);
    expect(sq?.system.queueWait?.mean ?? Number.POSITIVE_INFINITY).toBeLessThan(
      0.75 * (rr?.system.queueWait?.mean ?? 0),
    );
  });
});
