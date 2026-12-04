import { describe, expect, it } from "vitest";
import { ServerError } from "../src/data/server/client.ts";
import { countsFromJob, emptyCounts } from "../src/data/server/experiments.ts";
import { runFailure } from "../src/data/server/run-failure.ts";
import type { ExperimentDefinition } from "../src/data/types.ts";
import { formatSpan, MAX_TICKS, ticks, timing } from "../src/workspace/experiments/progress.ts";
import { RAN_WITH } from "./experiment-fixtures.ts";

const def = (replications: number, candidates: number): ExperimentDefinition => ({
  id: "e",
  name: "e",
  kind: "compare",
  baseline: "base",
  candidates: Array.from({ length: candidates }, (_, i) => `c${i}`),
  replications,
  horizon: { value: 8, unit: "h" },
  warmup: { value: 0, unit: "h" },
  seedPolicy: "common",
  baseSeed: 1,
  objectives: {},
});

describe("progress ticks", () => {
  it("draws one tick per replication up to the cap", () => {
    expect(ticks(3, 10)).toEqual([1, 1, 1, 0, 0, 0, 0, 0, 0, 0]);
  });

  // The bug: one DOM element per replication, up to millions for the contract's limits.
  it("buckets 10 000 replications into at most MAX_TICKS ticks", () => {
    const t = ticks(2_500, 10_000);
    expect(t).toHaveLength(MAX_TICKS);
    expect(t.filter((f) => f === 1)).toHaveLength(10);
    expect(t[10]).toBe(0);
  });

  it("shows a partly finished bucket as a partial tick", () => {
    const t = ticks(5, 80);
    expect(t[0]).toBe(1);
    expect(t[2]).toBeCloseTo(0.5);
    expect(t[3]).toBe(0);
  });
});

describe("experiment counts", () => {
  // The bug: arms were filled in order from one overall count, inventing a per-arm split. The
  // server names the baseline arm "baseline" whichever scenario it runs ("base" here).
  it("takes each arm's count from the server, never from a split of the total", () => {
    const arms = [
      { arm: "baseline", completed: 4, total: 10 },
      { arm: "c0", completed: 5, total: 10 },
      { arm: "c1", completed: 4, total: 10 },
    ];
    expect(countsFromJob(def(10, 2), { arms })).toEqual({
      arms: [
        { scenario: "base", done: 4, total: 10 },
        { scenario: "c0", done: 5, total: 10 },
        { scenario: "c1", done: 4, total: 10 },
      ],
      completed: 13,
      total: 30,
    });
  });

  it("reads 0 for an arm the server has not reported, and starts at 0", () => {
    const counts = countsFromJob(def(10, 1), { arms: [{ arm: "c0", completed: 2, total: 10 }] });
    expect(counts.arms.map((a) => a.done)).toEqual([0, 2]);
    expect(emptyCounts(def(10, 1)).completed).toBe(0);
  });
});

describe("experiment timing", () => {
  const job = (base: number, c0: number) => ({
    arms: [
      { arm: "baseline", completed: base, total: 10 },
      { arm: "c0", completed: c0, total: 10 },
    ],
  });
  const counts = countsFromJob(def(10, 1), job(3, 2));
  it("estimates the rest from the rate so far, once enough replications finished", () => {
    const t = timing(
      { status: "running", startedAt: 0, settings: RAN_WITH, workers: 4, ...counts },
      50_000,
    );
    expect(t).toEqual({ elapsedMs: 50_000, remainingMs: 150_000 });
  });

  it("gives no estimate from fewer than three replications", () => {
    const early = countsFromJob(def(10, 1), job(1, 1));
    expect(
      timing({ status: "running", startedAt: 0, settings: RAN_WITH, workers: 4, ...early }, 9_000)
        ?.remainingMs,
    ).toBeNull();
  });

  it("reads like people say it", () => {
    expect(formatSpan(45_000)).toBe("45 s");
    expect(formatSpan(120)).toBe("< 1 s");
    expect(formatSpan(185_000)).toBe("3 min 05 s");
    expect(formatSpan(4_320_000)).toBe("1 h 12 min");
  });
});

describe("run failure", () => {
  it("names what a user can act on and keeps the server's words", () => {
    const f = runFailure(
      new ServerError(
        "bad_response",
        "simulation.advance answered in an unexpected shape at snapshot",
      ),
    );
    expect(f.reason).toBe("mismatch");
    expect(f.message).toContain("unexpected shape");
    expect(runFailure(new ServerError("disconnected", "lost")).reason).toBe("disconnected");
    expect(runFailure(new Error("boom"))).toEqual({ reason: "engine", message: "boom" });
  });
});
