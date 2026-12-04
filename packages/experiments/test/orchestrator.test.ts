import { ExperimentResult, ExperimentResultV1, type ReplicationRecord } from "@torvel/contracts";
import { BASE_SCENARIO_NAME, executeRun, planRun } from "@torvel/model";
import { describe, expect, it } from "vitest";
import {
  createInProcessExecutor,
  type ExperimentEvent,
  executeTask,
  planExperiment,
  type ReplicationExecutor,
  type ReplicationTally,
  replicationsCsv,
  startExperiment,
  summaryCsv,
  upgradeResult,
} from "../src/index.ts";
import {
  ASSEMBLY_UTIL,
  lineDefinition,
  productionLine,
  run,
  runExpectingFailures,
  THROUGHPUT,
} from "./helpers.ts";

const HOLM_3 = { method: "holm", alpha: 0.05, size: 3 };

describe("startExperiment (in-process)", () => {
  it("runs every arm on the common seeds and reports per-replication progress", async () => {
    const events: ExperimentEvent[] = [];
    const started = startExperiment({
      project: productionLine(),
      definition: lineDefinition(),
      executor: createInProcessExecutor(),
      onEvent: (e) => events.push(e),
      jobId: "job-1",
    });
    if (!started.ok) throw new Error("plan failed");
    expect(started.job).toMatchObject({ id: "job-1", total: 16 });
    expect(events).toHaveLength(0); // returned before any replication ran
    const result = await started.job.result;

    expect(result.status).toBe("completed");
    expect(result.seeds).toEqual([1, 2, 3, 4]);
    expect(result.arms.map((a) => a.id)).toEqual([
      "baseline",
      "assembly_three_stations",
      "faster_repair",
      "faster_inspection",
    ]);
    for (const arm of result.arms) {
      expect(arm.status).toBe("completed");
      expect(arm.replications.map((r) => r.seed)).toEqual([1, 2, 3, 4]);
      expect(arm.manifest).toMatchObject({ status: "completed", seeds: [1, 2, 3, 4] });
      expect(arm.summaries.map((s) => s.metric)).toEqual([
        "system.throughputPerHour",
        "entityType.part.cycleTimeMean",
        "object.proc_assembly.utilizationCalendar",
      ]);
      expect(arm.summaries[0]?.estimate.kind).toBe("interval");
      expect(arm.summaries[0]?.difference === null).toBe(arm.role === "baseline");
    }
    const derived = result.arms[3];
    expect(derived?.manifest?.scenario).toBe("faster_inspection");
    expect(derived?.patches.map((p) => p.objectId)).toEqual(["proc_cutting", "pool_operators"]);
    expect(result.arms[1]?.manifest?.modelHash).not.toBe(result.arms[0]?.manifest?.modelHash);
    expect(result.ranking?.entries).toHaveLength(4);
    expect(result.ranking?.statement).toMatch(/not a proven global optimum/);

    const progress = events.filter((e) => e.type === "replication");
    expect(progress.map((e) => e.tally.settled)).toEqual(
      Array.from({ length: 16 }, (_, i) => i + 1),
    );
    expect(progress.at(-1)?.tally.arms.map((a) => a.completed)).toEqual([4, 4, 4, 4]);
    expect(events.at(-1)).toEqual({ type: "finished", jobId: "job-1", status: "completed" });

    expect(ExperimentResult.parse(JSON.parse(JSON.stringify(result)))).toEqual(result);

    // Every candidate's comparison on every metric is judged in one Holm family of three.
    for (const arm of result.arms.slice(1))
      for (const s of arm.summaries) expect(s.test?.family).toEqual(HOLM_3);

    // A result stored before families existed is re-judged on read, identical to a fresh one.
    const stored = JSON.parse(JSON.stringify(result));
    stored.resultVersion = 1;
    stored.assumptions = { intervals: "", pairing: "", quantiles: "", ranking: "" };
    stored.ranking = { verdict: { kind: "no-candidate" } };
    for (const arm of stored.arms) for (const s of arm.summaries) delete s.test;
    expect(ExperimentResult.safeParse(stored).success).toBe(false);
    expect(upgradeResult(ExperimentResultV1.parse(stored))).toEqual(result);
  });

  it("names no best on the arrival-limited line, where no candidate moves throughput", async () => {
    const result = await run(
      lineDefinition({ replications: 10, constraints: [] }),
      createInProcessExecutor(),
    );
    expect(result.ranking?.verdict).toEqual({
      kind: "no-difference",
      reason: "within-noise",
      compared: ["assembly_three_stations", "faster_repair", "faster_inspection"],
      family: HOLM_3,
    });
  });

  it("matches a rerun of a project scenario from its recorded manifest", async () => {
    const result = await run(lineDefinition({ replications: 3 }), createInProcessExecutor());
    const arm = result.arms[2];
    if (arm?.manifest == null) throw new Error("missing manifest");
    const planned = planRun(productionLine(), {
      scenario: arm.manifest.scenario,
      settings: arm.manifest.settings,
    });
    if (!planned.ok) throw new Error("replan failed");
    const rerun = executeRun(planned.plan);
    expect(rerun.manifest.modelHash).toBe(arm.manifest.modelHash);
    expect(
      rerun.outcomes.map((o) => (o.status === "failed" ? null : o.result.system.throughputPerHour)),
    ).toEqual(
      arm.replications.map((r) =>
        r.status === "completed" ? r.values["system.throughputPerHour"] : null,
      ),
    );
  });

  it("fails only the arm whose patched model is invalid", async () => {
    const definition = lineDefinition({
      candidates: [
        { id: "faster_repair", scenario: "faster_repair" },
        { id: "broken", patches: [{ objectId: "proc_assembly", path: ["capacity"], value: -1 }] },
      ],
    });
    const result = await run(definition, createInProcessExecutor());
    expect(result.status).toBe("completedWithErrors");
    const broken = result.arms.find((a) => a.id === "broken");
    expect(broken).toMatchObject({ status: "failed", manifest: null, replications: [] });
    expect(broken?.issues.some((i) => i.severity === "error")).toBe(true);
    expect(broken?.feasibility.status).toBe("unknown");
    expect(result.arms.filter((a) => a.status === "completed")).toHaveLength(2);
    expect(result.ranking?.unranked).toEqual(["broken"]);
  });

  it("keeps running when a replication fails, and leaves that arm out of the ranking", async () => {
    const inner = createInProcessExecutor();
    const flaky: ReplicationExecutor = {
      concurrency: 2,
      close: () => inner.close(),
      run: async (task, signal) =>
        task.arm === "faster_repair" && task.replication === 1
          ? {
              status: "failed",
              replication: 1,
              seed: task.seed,
              error: { code: "livelock", message: "stuck" },
            }
          : inner.run(task, signal),
    };
    const result = await runExpectingFailures(lineDefinition({ replications: 3 }), flaky);
    expect(result.status).toBe("completedWithErrors");
    const arm = result.arms.find((a) => a.id === "faster_repair");
    expect(arm?.status).toBe("failed");
    expect(arm?.manifest?.status).toBe("failed");
    expect(arm?.replications.map((r) => r.status)).toEqual(["completed", "failed", "completed"]);
    expect(arm?.summaries[0]?.difference?.pairs).toBe(2);
    expect(result.ranking?.unranked).toContain("faster_repair");
    expect(result.arms.filter((a) => a.status === "completed")).toHaveLength(3);
  });

  it("records a crashing executor as a failed replication instead of rejecting", async () => {
    const crashing: ReplicationExecutor = {
      concurrency: 1,
      close: async () => {},
      run: () => Promise.reject(new Error("boom")),
    };
    const result = await runExpectingFailures(lineDefinition({ replications: 2 }), crashing);
    const record = result.arms[0]?.replications[0];
    expect(record).toMatchObject({
      status: "failed",
      error: { code: "internal", message: "boom" },
    });
  });

  it("cancels: stops dispatching and marks the rest cancelled", async () => {
    let job: { cancel(): void } | undefined;
    let last: ReplicationTally | undefined;
    const started = startExperiment({
      project: productionLine(),
      definition: lineDefinition(),
      executor: createInProcessExecutor(),
      onEvent: (e) => {
        if (e.type === "replication") {
          last = e.tally;
          if (e.tally.completed === 2) job?.cancel();
        }
      },
    });
    if (!started.ok) throw new Error("plan failed");
    job = started.job;
    const result = await started.job.result;
    expect(result.status).toBe("cancelled");
    const completed = result.arms
      .flatMap((a) => a.replications)
      .filter((r) => r.status === "completed");
    expect(completed).toHaveLength(2);
    expect(result.arms[0]?.manifest?.status).toBe("cancelled");
    // Cancelled replications settle but never count as completed evidence.
    expect(last?.completed).toBe(2);
    expect(last?.settled).toBe(last?.total);
  });

  // The bug: arms ran one after another, so a cancel left the baseline full and the rest empty,
  // with no replication paired across arms. Replication-major dispatch keeps arms in step.
  it("keeps arms in step, so a cancelled experiment still has paired replications", async () => {
    let job: { cancel(): void } | undefined;
    const definition = lineDefinition({ replications: 6 });
    const arms = 1 + definition.candidates.length;
    const started = startExperiment({
      project: productionLine(),
      definition,
      executor: createInProcessExecutor(),
      onEvent: (e) => {
        if (e.type === "replication" && e.tally.completed === arms * 2) job?.cancel();
      },
    });
    if (!started.ok) throw new Error("plan failed");
    job = started.job;
    const result = await started.job.result;
    for (const arm of result.arms)
      expect(arm.replications.map((r) => r.status)).toEqual([
        "completed",
        "completed",
        "cancelled",
        "cancelled",
        "cancelled",
        "cancelled",
      ]);
  });

  it("rejects experiments with unknown scenarios, metrics, or clashing candidate ids", () => {
    const start = (definition: ReturnType<typeof lineDefinition>) =>
      startExperiment({
        project: productionLine(),
        definition,
        executor: createInProcessExecutor(),
      });
    const unknownScenario = start(lineDefinition({ candidates: [{ id: "x", scenario: "nope" }] }));
    expect(unknownScenario.ok ? [] : unknownScenario.issues.map((i) => i.message)).toEqual([
      'Candidate "x" uses unknown scenario "nope"',
    ]);
    const badMetric = start(
      lineDefinition({
        metrics: [
          { scope: "object", objectId: "q_raw", metric: "utilizationCalendar" },
          { scope: "object", objectId: "ghost", metric: "entered" },
        ],
      }),
    );
    expect(badMetric.ok ? 0 : badMetric.issues.length).toBe(2);
    const clash = start(
      lineDefinition({
        candidates: [
          {
            id: "faster_repair",
            patches: [{ objectId: "proc_assembly", path: ["capacity"], value: 3 }],
          },
        ],
      }),
    );
    expect(clash.ok ? "" : clash.issues[0]?.code).toBe("duplicate_id");
  });
});

describe("plan", () => {
  it("hands executors deep-frozen compiled models", () => {
    const planned = planExperiment(productionLine(), lineDefinition());
    if (!planned.ok) throw new Error("plan failed");
    const arm = planned.plan.arms[0];
    if (!arm?.plan.ok) throw new Error("arm failed");
    expect(Object.isFrozen(arm.plan.engineModel)).toBe(true);
    expect(Object.isFrozen(arm.plan.engineModel.nodes[0])).toBe(true);
  });

  // Results, Experiments, the CLI and MCP all print arm labels: an arm that runs a project
  // scenario must carry that scenario's name, not its id or a generic "Baseline".
  it("names each arm after the scenario it runs unless the candidate has its own label", () => {
    const planned = planExperiment(
      productionLine(),
      lineDefinition({ baseline: "faster_repair", candidates: lineDefinition().candidates }),
    );
    if (!planned.ok) throw new Error("plan failed");
    expect(planned.plan.arms.map((a) => [a.id, a.label])).toEqual([
      ["baseline", "Faster cutting repair"],
      ["assembly_three_stations", "Third assembly station"],
      ["faster_repair", "Faster cutting repair"],
      ["faster_inspection", "Faster inspection, more operators"],
    ]);
    const base = planExperiment(productionLine(), lineDefinition());
    expect(base.ok && base.plan.arms[0]?.label).toBe(BASE_SCENARIO_NAME);
  });

  it("records an explicit seed list as given", () => {
    const planned = planExperiment(
      productionLine(),
      lineDefinition({ replications: 3, seedPolicy: { kind: "explicit", seeds: [42, 7, 99] } }),
    );
    expect(planned.ok && planned.plan.seeds).toEqual([42, 7, 99]);
  });

  it("returns only tracked metric values from a replication", () => {
    const planned = planExperiment(productionLine(), lineDefinition());
    if (!planned.ok || !planned.plan.arms[0]?.plan.ok) throw new Error("plan failed");
    const { plan } = planned;
    const record: ReplicationRecord = executeTask(
      {
        arm: "baseline",
        model: planned.plan.arms[0].plan.engineModel,
        replication: 0,
        seed: 1,
        horizon: plan.horizon,
        warmup: plan.warmup,
        metrics: plan.metrics,
        wipBuckets: null,
      },
      () => false,
    );
    expect(record.status === "completed" && Object.keys(record.values)).toEqual(
      plan.metrics.map((m) => m.key),
    );
  });
});

describe("CSV export", () => {
  it("writes one row per replication and one per arm and metric", async () => {
    const definition = lineDefinition({ replications: 2, metrics: [THROUGHPUT, ASSEMBLY_UTIL] });
    const result = await run(definition, createInProcessExecutor());
    const reps = replicationsCsv(result).trimEnd().split("\r\n");
    expect(reps[0]).toBe(
      "arm,label,replication,seed,status,event_count,system.throughputPerHour,entityType.part.cycleTimeMean,object.proc_assembly.utilizationCalendar",
    );
    expect(reps).toHaveLength(1 + 4 * 2);
    expect(reps[7]).toMatch(
      /^faster_inspection,"Faster inspection, more operators",0,1,completed,\d+,/,
    );
    const summary = summaryCsv(result).trimEnd().split("\r\n");
    expect(summary[0]).toContain("mean,std_dev,ci95_lower,ci95_upper");
    expect(summary[0]).toContain("diff_mean");
    expect(summary).toHaveLength(1 + 4 * 3);
  });
});
