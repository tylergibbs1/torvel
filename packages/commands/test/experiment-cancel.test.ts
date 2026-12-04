import type { ExperimentResult } from "@torvel/contracts";
import { createThreadExecutor } from "@torvel/experiments/thread-executor";
import { afterEach, describe, expect, it } from "vitest";
import type { JobStatus, Session } from "../src/index.ts";
import { ok, session } from "./helpers.ts";

const open: Session[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((s) => s.dispose()));
});

const longExperiment = {
  name: "Long",
  horizon: { value: 400, unit: "h" },
  warmup: { value: 0, unit: "s" },
  replications: 200,
  candidates: [
    { id: "cap4", patches: [{ objectId: "proc_assembly", path: ["capacity"], value: 4 }] },
  ],
  objectives: [{ metric: { scope: "system", metric: "throughputPerHour" }, direction: "maximize" }],
};

describe("experiment.cancel", () => {
  it("stops workers mid-run and reports how many replications actually finished", async () => {
    const s = session({ executor: createThreadExecutor({ size: 2 }) });
    open.push(s);
    await ok(s, "sample.open", { name: "production-line" });
    const progress: number[] = [];
    let threeDone: () => void = () => {};
    const underway = new Promise<void>((resolve) => {
      threeDone = resolve;
    });
    s.events.on((e) => {
      if ((e.type === "job.progress" || e.type === "job.finished") && e.job.kind === "experiment") {
        progress.push(e.job.progress.completed);
        if (e.job.progress.completed >= 3) threeDone();
      }
    });
    const run = await ok<{ jobId: string; total: number }>(s, "experiment.run", {
      definition: longExperiment,
    });
    expect(run.total).toBe(400);
    await underway;
    const cancelledAt = performance.now();
    const status = await ok<JobStatus>(s, "experiment.cancel", { jobId: run.jobId });
    const latency = performance.now() - cancelledAt;

    expect(status.status).toBe("cancelled");
    // Within one replication per worker: nowhere near the full 400.
    expect(status.progress.completed).toBeLessThan(40);
    expect(latency).toBeLessThan(5_000);
    const { result } = await ok<{ result: ExperimentResult }>(s, "experiment.status", {
      jobId: run.jobId,
    });
    const completed = result.arms
      .flatMap((a) => a.replications)
      .filter((r) => r.status === "completed").length;
    expect(result.status).toBe("cancelled");
    expect(completed).toBe(status.progress.completed);
    expect(Math.max(...progress)).toBe(status.progress.completed);
  }, 60_000);
});
