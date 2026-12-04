import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  createInProcessExecutor,
  type ReplicationExecutor,
  startExperiment,
} from "../src/index.ts";
import { createThreadExecutor } from "../src/thread/executor.ts";
import { lineDefinition, productionLine, run, withInFlight } from "./helpers.ts";

const executors: ReplicationExecutor[] = [];
const threads = (options: Parameters<typeof createThreadExecutor>[0] = {}) => {
  const ex = createThreadExecutor(options);
  executors.push(ex);
  return ex;
};
afterEach(async () => {
  await Promise.all(executors.splice(0).map((e) => e.close()));
});

describe("thread executor", () => {
  it("bounds concurrency to min(cores - 1, 8) by default", () => {
    const cores = navigator.hardwareConcurrency;
    expect(threads().concurrency).toBe(Math.max(1, Math.min(cores - 1, 8)));
  });

  it("gives results identical to the in-process executor", async () => {
    const definition = lineDefinition({ replications: 6 });
    const [inProcess, threaded] = await Promise.all([
      run(definition, createInProcessExecutor()),
      run(definition, threads({ size: 3 })),
    ]);
    expect(threaded.status).toBe("completed");
    expect(threaded).toEqual(inProcess);
  });

  it("runs a 50-replication production-line experiment with bounded worker memory", async () => {
    const definition = lineDefinition({
      horizon: { value: 168, unit: "h" },
      warmup: { value: 24, unit: "h" },
      replications: 50,
    });
    const started = performance.now();
    const result = await run(definition, threads({ maxOldGenerationSizeMb: 64 }));
    const seconds = (performance.now() - started) / 1000;
    console.info(`50 replications x ${result.arms.length} arms: ${seconds.toFixed(2)} s`);
    expect(result.status).toBe("completed");
    for (const arm of result.arms) {
      expect(arm.replications).toHaveLength(50);
      expect(
        arm.summaries.every((s) => s.estimate.kind === "interval" && s.estimate.n === 50),
      ).toBe(true);
    }
    // Only tracked values are kept per replication: no traces or full results.
    expect(JSON.stringify(result).length).toBeLessThan(250_000);
  }, 60_000);

  // A replication's live heap stays near 20 MB, but V8's default young generation promoted its
  // short-lived objects in batches big enough to cross a tight old-generation cap, and Node
  // terminates a worker at the first sign of that, before a full collection would free them.
  it("completes every replication with eight workers under a 32 MB heap cap", async () => {
    const definition = lineDefinition({
      horizon: { value: 168, unit: "h" },
      warmup: { value: 24, unit: "h" },
      replications: 50,
    });
    await run(definition, threads({ size: 8, maxOldGenerationSizeMb: 32 }));
  }, 60_000);

  it("returns control within 2 s of cancellation", async () => {
    const definition = lineDefinition({ horizon: { value: 200_000, unit: "h" }, replications: 8 });
    const { executor, inFlight } = withInFlight(threads({ size: 2 }));
    const started = startExperiment({ project: productionLine(), definition, executor });
    if (!started.ok) throw new Error("plan failed");
    await inFlight;
    const cancelledAt = performance.now();
    started.job.cancel();
    const result = await started.job.result;
    const latency = performance.now() - cancelledAt;
    console.info(`cancellation latency: ${latency.toFixed(0)} ms`);
    expect(latency).toBeLessThan(2000);
    expect(result.status).toBe("cancelled");
    expect(result.arms.flatMap((a) => a.replications).every((r) => r.status === "cancelled")).toBe(
      true,
    );
  }, 20_000);

  it("runs the edited model when a later experiment reuses an arm id", async () => {
    // One worker, so the second experiment lands on the worker that holds the first one's
    // "baseline" model. Arm ids repeat across experiments; the model behind them does not.
    const ex = threads({ size: 1 });
    const definition = lineDefinition({ replications: 2, candidates: [] });
    await run(definition, ex);
    const edited = productionLine();
    for (const o of edited.model.objects)
      if (o.id === "pool_operators") Object.assign(o, { capacity: 1 });
    const start = (executor: ReplicationExecutor) => {
      const started = startExperiment({ project: edited, definition, executor });
      if (!started.ok) throw new Error(JSON.stringify(started.issues));
      return started.job.result;
    };
    const [threaded, inProcess] = await Promise.all([start(ex), start(createInProcessExecutor())]);
    expect(threaded).toEqual(inProcess);
  });

  it("cancels in-flight and later replications once closed, without starting workers", async () => {
    const ex = threads({ size: 1 });
    const { executor, inFlight } = withInFlight(ex);
    const definition = lineDefinition({ horizon: { value: 200_000, unit: "h" }, replications: 3 });
    const started = startExperiment({ project: productionLine(), definition, executor });
    if (!started.ok) throw new Error("plan failed");
    await inFlight;
    await ex.close();
    const result = await started.job.result;
    const statuses = new Set(result.arms.flatMap((a) => a.replications).map((r) => r.status));
    expect([...statuses]).toEqual(["cancelled"]);
  }, 20_000);

  it("replaces workers terminated after cancellation and keeps working", async () => {
    // terminateAfterMs 0 forces the hard-stop path instead of the shared cancel flag.
    const ex = threads({ size: 2, terminateAfterMs: 0 });
    const { executor, inFlight } = withInFlight(ex);
    const first = startExperiment({
      project: productionLine(),
      definition: lineDefinition({ horizon: { value: 200_000, unit: "h" } }),
      executor,
    });
    if (!first.ok) throw new Error("plan failed");
    await inFlight;
    first.job.cancel();
    await first.job.result;
    const definition = lineDefinition({ replications: 2 });
    expect(await run(definition, ex)).toEqual(await run(definition, createInProcessExecutor()));
  }, 20_000);
});

describe("dependency rule", () => {
  // Node-only code lives behind its own export (./thread-executor, ./remote), never the index the
  // browser bundles reach.
  it("keeps Node-only imports in src/thread and src/remote", () => {
    const src = join(import.meta.dirname, "..", "src");
    const files = readdirSync(src, { recursive: true, encoding: "utf8" }).filter(
      (f) => f.endsWith(".ts") && !f.startsWith("thread") && !f.startsWith("remote"),
    );
    expect(files.length).toBeGreaterThan(5);
    for (const f of files) {
      expect(readFileSync(join(src, f), "utf8"), f).not.toMatch(/from "node:/);
    }
  });
});
