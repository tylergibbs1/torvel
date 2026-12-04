import { mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SimSnapshot } from "@torvel/contracts";
import { hashProjectDir, RecentProjects, RecoveryStore, STALE_TEMP_MS } from "@torvel/persistence";
import { describe, expect, it, vi } from "vitest";
import type { JobStatus } from "../src/index.ts";
import { type JobKind, type JobState, jobTransition } from "../src/jobs.ts";
import { err, GUI, ok, session } from "./helpers.ts";

/** Makes the engine throw a plain Error (an engine defect, not a model problem) while set. */
const engineFault = vi.hoisted(() => ({ on: false }));
vi.mock("@torvel/engine", async (original) => {
  const engine = await original<typeof import("@torvel/engine")>();
  return {
    ...engine,
    runReplication: (...args: Parameters<typeof engine.runReplication>) => {
      if (engineFault.on) throw new Error("engine invariant broken");
      return engine.runReplication(...args);
    },
  };
});

const NO_WARMUP = { value: 0, unit: "s" };

const capacityExperiment = {
  name: "Capacity",
  horizon: { value: 2, unit: "h" },
  warmup: NO_WARMUP,
  replications: 3,
  candidates: [
    { id: "cap4", patches: [{ objectId: "proc_assembly", path: ["capacity"], value: 4 }] },
  ],
  objectives: [{ metric: { scope: "system", metric: "throughputPerHour" }, direction: "maximize" }],
};

const ONE_REPLICATION = {
  replications: 1,
  horizon: { value: 1, unit: "h" },
  warmup: NO_WARMUP,
  wait: true,
};

const tempDir = (prefix: string) => mkdtemp(join(tmpdir(), prefix));

async function sample(name: "production-line" | "warehouse" = "production-line") {
  const s = session();
  await ok(s, "sample.open", { name });
  return s;
}

describe("simulation", () => {
  it("runs a batch job and stores a summarized run", async () => {
    const s = await sample();
    const started = await ok<{ jobId: string; status: string; runId: string }>(
      s,
      "simulation.start",
      {
        replications: 3,
        seed: 42,
        horizon: { value: 2, unit: "h" },
        warmup: NO_WARMUP,
        wait: true,
      },
    );
    expect(started.status).toBe("completed");
    const run = await ok<{
      manifest: { seeds: number[]; status: string };
      summary: { metrics: Record<string, { kind: string; n: number }> };
    }>(s, "results.get", { runId: started.runId });
    expect(run.manifest.seeds).toEqual([42, 43, 44]);
    expect(run.manifest.status).toBe("completed");
    expect(run.summary.metrics["system.throughputPerHour"]).toMatchObject({
      kind: "interval",
      n: 3,
    });
  });

  it("is deterministic for the same seeds", async () => {
    const a = await sample();
    const b = await sample();
    const run = async (s: typeof a) => {
      const { runId } = await ok<{ runId: string }>(s, "simulation.start", {
        replications: 2,
        seed: 9,
        horizon: { value: 1, unit: "h" },
        warmup: NO_WARMUP,
        wait: true,
      });
      return (await ok<{ summary: unknown }>(s, "results.get", { runId })).summary;
    };
    expect(await run(a)).toEqual(await run(b));
  });

  it("refuses to run an invalid model with validation_failed", async () => {
    const s = await sample();
    await ok(s, "model.apply", {
      expectedRevision: s.revision,
      ops: [{ op: "remove_object", id: "q_buffer" }],
    });
    const e = await err(s, "simulation.start", {});
    expect(e.code).toBe("validation_failed");
    expect(e.issues?.length).toBeGreaterThan(0);
  });

  it("steps and advances an interactive playback, emitting snapshots", async () => {
    const s = await sample();
    const snapshots: SimSnapshot[] = [];
    s.events.on((e) => {
      if (e.type === "run.snapshot") snapshots.push(e.snapshot);
    });
    const { jobId } = await ok<{ jobId: string }>(s, "simulation.start", {
      mode: "interactive",
      seed: 3,
    });
    const stepped = await ok<{ snapshot: SimSnapshot }>(s, "simulation.step", { jobId, count: 5 });
    expect(stepped.snapshot.eventCount).toBe(5);
    const advanced = await ok<{ snapshot: SimSnapshot; job: JobStatus }>(s, "simulation.advance", {
      jobId,
      byMs: 600_000,
    });
    expect(advanced.snapshot.timeMs).toBe(stepped.snapshot.timeMs + 600_000);
    expect(advanced.job.timeMs).toBe(advanced.snapshot.timeMs);
    expect(snapshots).toHaveLength(2);
    await ok(s, "simulation.cancel", { jobId });
    expect((await err(s, "simulation.step", { jobId })).code).toBe("cancelled");
  });

  it("fails a batch job whose engine throws, instead of leaving it running", async () => {
    const s = await sample();
    engineFault.on = true;
    try {
      const { jobId } = await ok<{ jobId: string }>(s, "simulation.start", {
        ...ONE_REPLICATION,
        wait: false,
      });
      await s.jobs.get(jobId).done;
      const { job } = await ok<{ job: JobStatus }>(s, "job.status", { jobId });
      expect(job.status).toBe("failed");
      expect(job.error).toMatchObject({ code: "internal", message: "engine invariant broken" });
    } finally {
      engineFault.on = false;
    }
  });

  it("cancels a batch job between replications", async () => {
    const s = await sample();
    const { jobId } = await ok<{ jobId: string }>(s, "simulation.start", {
      replications: 200,
      horizon: { value: 8, unit: "h" },
      warmup: NO_WARMUP,
    });
    const status = await ok<JobStatus>(s, "simulation.cancel", { jobId });
    expect(status.status).toBe("cancelled");
    expect(status.progress.completed).toBeLessThan(200);
  });
});

describe("job lifecycle", () => {
  it("allows exactly the moves of each kind's table, and nothing out of an end", () => {
    const ends = ["completed", "cancelled", "failed"] as const;
    const batch: { readonly [S in JobState]: readonly JobState[] } = {
      queued: ["running", "cancelled", "failed"],
      running: ends,
      ended: [],
      completed: [],
      cancelled: [],
      failed: [],
    };
    const allowed: { readonly [K in JobKind]: { readonly [S in JobState]: readonly JobState[] } } =
      {
        simulation: batch,
        experiment: batch,
        // A playback reaches the horizon (ended) and a seek back runs it again; only closing it or
        // a failure ends the job.
        playback: {
          ...batch,
          queued: [],
          running: ["ended", "cancelled", "failed"],
          ended: ["running", "cancelled", "failed"],
        },
      };
    const states = Object.keys(batch) as JobState[];
    for (const kind of Object.keys(allowed) as JobKind[]) {
      for (const from of states) {
        for (const to of states) {
          expect(jobTransition(kind, from, to), `${kind}: ${from} → ${to}`).toBe(
            allowed[kind][from].includes(to) ? to : null,
          );
        }
      }
    }
  });
});

describe("results", () => {
  it("compares runs with paired differences when seeds match", async () => {
    const s = await sample();
    await ok(s, "scenario.create", {
      expectedRevision: s.revision,
      scenario: {
        id: "cap4",
        name: "Four",
        patches: [{ objectId: "proc_assembly", path: ["capacity"], value: 4 }],
      },
    });
    const horizon = { value: 4, unit: "h" };
    const warmup = NO_WARMUP;
    const base = await ok<{ runId: string }>(s, "simulation.start", {
      replications: 4,
      seed: 1,
      horizon,
      warmup,
      wait: true,
    });
    const cand = await ok<{ runId: string }>(s, "simulation.start", {
      scenario: "cap4",
      replications: 4,
      seed: 1,
      horizon,
      warmup,
      wait: true,
    });
    const cmp = await ok<{
      paired: boolean;
      metrics: { metric: string; difference: { pairs: number } | null }[];
    }>(s, "results.compare", {
      baseRunId: base.runId,
      candidateRunId: cand.runId,
      metrics: [{ scope: "system", metric: "throughputPerHour" }],
    });
    expect(cmp.paired).toBe(true);
    expect(cmp.metrics[0]).toMatchObject({
      metric: "system.throughputPerHour",
      difference: { pairs: 4 },
    });
  });

  it("exports csv, json and an html report with provenance", async () => {
    const s = await sample("warehouse");
    const { runId } = await ok<{ runId: string }>(s, "simulation.start", {
      replications: 2,
      horizon: { value: 1, unit: "h" },
      warmup: NO_WARMUP,
      wait: true,
    });
    const csv = await ok<{ content: string }>(s, "results.export", { runId, format: "csv" });
    expect(csv.content.split("\r\n")[0]).toContain("throughput_per_hour");
    const json = await ok<{ content: string }>(s, "results.export", { runId, format: "json" });
    expect(JSON.parse(json.content).manifest.engineVersion).toBeTypeOf("string");
    const html = await ok<{ content: string }>(s, "results.export", { runId, format: "html" });
    for (const section of [
      "Inputs",
      "Run configuration",
      "Results and uncertainty",
      "Limitations",
      "Provenance",
    ]) {
      expect(html.content).toContain(`<h2>${section}</h2>`);
    }
    expect(html.content).not.toContain("<script");
  });

  it("a report says the current model matches a scenario run made from it", async () => {
    const s = await sample();
    const { runId } = await ok<{ runId: string }>(s, "simulation.start", {
      ...ONE_REPLICATION,
      scenario: "faster_repair",
    });
    const matches = async () =>
      (await ok<{ content: string }>(s, "results.export", { runId, format: "html" })).content.match(
        /Current model matches run<\/td><td>([^<]*)/,
      )?.[1];
    expect(await matches()).toBe("yes");
    const { revision } = await ok<{ revision: number }>(s, "project.info", {});
    await ok(s, "model.apply", {
      expectedRevision: revision,
      ops: [{ op: "set_parameter", objectId: "proc_assembly", path: ["capacity"], value: 4 }],
    });
    expect(await matches()).toMatch(/^no/);
  });

  it("runs an experiment through @torvel/experiments and exports it", async () => {
    const s = await sample();
    const run = await ok<{ jobId: string; experimentId: string; status: string }>(
      s,
      "experiment.run",
      { wait: true, definition: capacityExperiment },
    );
    expect(run.status).toBe("completed");
    const status = await ok<{ result: { arms: { id: string }[]; ranking: { statement: string } } }>(
      s,
      "experiment.status",
      { jobId: run.jobId },
    );
    expect(status.result.arms.map((a) => a.id)).toEqual(["baseline", "cap4"]);
    const html = await ok<{ content: string }>(s, "results.export", {
      experimentId: run.experimentId,
      format: "html",
    });
    expect(html.content).toContain("Paired difference");
  });

  it("records the revision and model it ran on, including unsaved edits", async () => {
    const s = await sample();
    const before = s.revision;
    await ok(s, "model.apply", {
      expectedRevision: before,
      ops: [{ op: "set_parameter", objectId: "proc_assembly", path: ["capacity"], value: 3 }],
    });
    const run = await ok<{ experimentId: string; revision: number }>(s, "experiment.run", {
      wait: true,
      definition: capacityExperiment,
    });
    expect(run.revision).toBe(before + 1);
    const got = await ok<{
      revision: number | null;
      result: { arms: { manifest: { modelHash: string } }[] };
    }>(s, "results.get", { experimentId: run.experimentId });
    expect(got.revision).toBe(before + 1);
    const hash = got.result.arms[0]?.manifest.modelHash;
    const info = await ok<{ modelHash: string }>(s, "project.info");
    expect(info.modelHash).toBe(hash);
  });

  it("rejects an invalid experiment definition with invalid_input", async () => {
    const s = await sample();
    const e = await err(s, "experiment.run", {
      definition: {
        name: "x",
        horizon: { value: 1, unit: "h" },
        warmup: NO_WARMUP,
        replications: 2,
      },
    });
    expect(e.code).toBe("invalid_input");
  });
});

describe("project files", () => {
  it("saves, reopens, stores runs and recovers autosaved work", async () => {
    const dir = await tempDir("torvel-cmd-");
    const store = new RecoveryStore(join(await tempDir("torvel-appdata-"), "recovery"));
    const s = session({ recovery: { store, autosaveDelayMs: 5 } });
    await ok(s, "sample.open", { name: "warehouse" });
    await ok(s, "project.save", { path: dir });
    expect((await ok<{ dirty: boolean }>(s, "project.info")).dirty).toBe(false);
    const { runId } = await ok<{ runId: string }>(s, "simulation.start", ONE_REPLICATION);
    expect(await readdir(join(dir, "runs"))).toContain(runId);

    await ok(s, "model.apply", {
      expectedRevision: s.revision,
      ops: [
        {
          op: "set_run_settings",
          runSettings: { horizon: { value: 3, unit: "h" }, warmup: NO_WARMUP },
        },
      ],
    });
    await s.flushAutosave();
    expect(await readFile(store.fileFor(dir), "utf8")).toContain('"value": 3');
    // The project folder holds only project content, results and its .gitignore.
    expect((await readdir(dir)).sort()).toEqual(
      [".gitignore", "assets", "layout.json", "project.json", "runs"].sort(),
    );

    const t = session({ recovery: { store, autosaveDelayMs: null } });
    const opened = await ok<{ recoveryAvailable: unknown }>(t, "project.open", { path: dir });
    expect(opened.recoveryAvailable).not.toBeNull();
    await ok(t, "project.open", { path: dir, recover: true, discardUnsaved: true });
    expect(t.requireDoc().files.project.runSettings.horizon).toEqual({ value: 3, unit: "h" });
    expect((await ok<{ kind: string }>(t, "results.get", { runId })).kind).toBe("run");
  });

  it("removes the temp file a killed autosave left, once the next session starts", async () => {
    const store = new RecoveryStore(join(await tempDir("torvel-appdata-"), "recovery"));
    await mkdir(store.dir, { recursive: true });
    const copy = store.fileFor(await tempDir("torvel-cmd-"));
    const name = copy.split("/").pop();
    const killed = join(store.dir, `.${name}.0123456789ab.tmp`);
    await writeFile(copy, "{}");
    await writeFile(killed, "{");
    const crashed = (Date.now() - STALE_TEMP_MS - 1000) / 1000;
    await utimes(killed, crashed, crashed);
    const s = session({ recovery: { store, autosaveDelayMs: 5 } });
    await s.flushAutosave();
    expect(await readdir(store.dir)).toEqual([name]);
  });

  it("drops the recovery copy on save and offers none afterwards", async () => {
    const dir = await tempDir("torvel-cmd-");
    const store = new RecoveryStore(join(await tempDir("torvel-appdata-"), "recovery"));
    const s = session({ recovery: { store, autosaveDelayMs: 60_000 } });
    await ok(s, "sample.open", { name: "warehouse" });
    await ok(s, "project.save", { path: dir });
    await ok(s, "model.apply", {
      expectedRevision: s.revision,
      ops: [{ op: "remove_object", id: "q_dock" }],
    });
    await s.flushAutosave();
    await ok(s, "project.save", {});
    const t = session({ recovery: { store, autosaveDelayMs: null } });
    const opened = await ok<{ recoveryAvailable: unknown }>(t, "project.open", { path: dir });
    expect(opened.recoveryAvailable).toBeNull();
  });

  it("drops the recovery copy when undo returns to the saved state", async () => {
    // Regression: undo back to clean left the pending autosave (and any copy it wrote), so the
    // next open offered to recover an edit the user had undone.
    const dir = await tempDir("torvel-cmd-");
    const store = new RecoveryStore(join(await tempDir("torvel-appdata-"), "recovery"));
    const s = session({ recovery: { store, autosaveDelayMs: 60_000 } });
    await ok(s, "sample.open", { name: "warehouse" });
    await ok(s, "project.save", { path: dir });
    await ok(s, "model.apply", {
      expectedRevision: s.revision,
      ops: [{ op: "remove_object", id: "q_dock" }],
    });
    await s.flushAutosave();
    await ok(s, "model.apply", {
      expectedRevision: s.revision,
      ops: [
        {
          op: "set_run_settings",
          runSettings: { horizon: { value: 3, unit: "h" }, warmup: NO_WARMUP },
        },
      ],
    });
    await ok(s, "history.undo", { expectedRevision: s.revision });
    await ok(s, "history.undo", { expectedRevision: s.revision });
    expect((await ok<{ dirty: boolean }>(s, "project.info")).dirty).toBe(false);
    await s.flushAutosave();
    const t = session({ recovery: { store, autosaveDelayMs: null } });
    const opened = await ok<{ recoveryAvailable: unknown }>(t, "project.open", { path: dir });
    expect(opened.recoveryAvailable).toBeNull();
  });

  it("keeps a recovery copy of unsaved work when another project replaces it", async () => {
    // Regression: replacing the document cancelled the pending autosave, so "Don't save" on
    // switching projects left no recovery copy of the edits it discarded.
    const dir = await tempDir("torvel-cmd-");
    const store = new RecoveryStore(join(await tempDir("torvel-appdata-"), "recovery"));
    const s = session({ recovery: { store, autosaveDelayMs: 60_000 } });
    await ok(s, "sample.open", { name: "warehouse" });
    await ok(s, "project.save", { path: dir });
    await ok(s, "model.apply", {
      expectedRevision: s.revision,
      ops: [{ op: "remove_object", id: "q_dock" }],
    });
    await ok(s, "sample.open", { name: "production-line", discardUnsaved: true });
    await s.flushAutosave();
    const t = session({ recovery: { store, autosaveDelayMs: null } });
    const opened = await ok<{ recoveryAvailable: unknown }>(t, "project.open", { path: dir });
    expect(opened.recoveryAvailable).not.toBeNull();
  });

  it("lists recently opened and saved projects, newest first, flagging missing folders", async () => {
    const appData = await tempDir("torvel-appdata-");
    const recent = new RecentProjects(join(appData, "recent.json"));
    const a = await tempDir("torvel-cmd-");
    const b = await tempDir("torvel-cmd-");
    const s = session({ recent });
    await ok(s, "sample.open", { name: "warehouse" });
    await ok(s, "project.save", { path: a });
    await ok(s, "sample.open", { name: "production-line", discardUnsaved: true });
    await ok(s, "project.save", { path: b });
    await ok(s, "project.open", { path: a });
    // Bundled samples open as unsaved copies and are never listed.
    await ok(s, "sample.open", { name: "warehouse" });
    await rm(b, { recursive: true });
    const t = session({ recent });
    const { projects } = await ok<{
      projects: { path: string; name: string; exists: boolean }[];
    }>(t, "project.recent");
    expect(projects.map((p) => [p.path, p.exists])).toEqual([
      [a, true],
      [b, false],
    ]);
    expect(projects[0]?.name).toBe("Warehouse");
  });

  it("stores experiments and runs in runs/, reloadable after reopening, within retention", async () => {
    const dir = await tempDir("torvel-cmd-");
    const s = session({ keepResults: 3 });
    await ok(s, "sample.open", { name: "production-line" });
    // Results produced before the first save are stored when the project is saved.
    const early = await ok<{ runId: string }>(s, "simulation.start", ONE_REPLICATION);
    await ok(s, "project.save", { path: dir });
    const hash = await hashProjectDir(dir);
    const { experimentId } = await ok<{ experimentId: string }>(s, "experiment.run", {
      wait: true,
      definition: capacityExperiment,
    });
    const later: string[] = [];
    for (let i = 0; i < 2; i++) {
      later.push((await ok<{ runId: string }>(s, "simulation.start", ONE_REPLICATION)).runId);
    }
    expect(await hashProjectDir(dir)).toBe(hash);

    const t = session();
    await ok(t, "project.open", { path: dir });
    const listed = await ok<{ results: { id: string; kind: string; stored: boolean }[] }>(
      t,
      "results.list",
    );
    // keepResults 3: the oldest (the early run) was pruned. Newest first.
    expect(listed.results.map((r) => r.id)).toEqual([...later].reverse().concat(experimentId));
    expect(listed.results.every((r) => r.stored)).toBe(true);
    expect(listed.results.at(-1)?.kind).toBe("experiment");
    const exp = await ok<{ kind: string; result: { arms: unknown[] } }>(t, "results.get", {
      experimentId,
    });
    expect(exp.result.arms).toHaveLength(2);
    expect((await err(t, "results.get", { runId: early.runId })).code).toBe("not_found");
  });

  it("guards unsaved changes when replacing the document", async () => {
    const s = await sample();
    await ok(
      s,
      "model.apply",
      { expectedRevision: s.revision, ops: [{ op: "remove_object", id: "q_buffer" }] },
      GUI,
    );
    expect((await err(s, "sample.open", { name: "warehouse" })).code).toBe("unsaved_changes");
    await ok(s, "sample.open", { name: "warehouse", discardUnsaved: true });
  });

  it("requires an open project with a typed error", async () => {
    const s = session();
    expect((await err(s, "model.inspect")).code).toBe("no_project");
    expect((await err(s, "nope.cmd")).code).toBe("unknown_command");
    expect((await err(s, "model.get_object", { id: 5 })).code).toBe("invalid_input");
  });
});
