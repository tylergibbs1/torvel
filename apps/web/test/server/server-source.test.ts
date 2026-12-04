import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSession, policy, RecentProjects, RecoveryStore } from "@torvel/commands";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { HistoryView } from "../../src/data/history/history-feed.ts";
import type { ServerClient } from "../../src/data/server/client.ts";
import { keyed } from "../../src/data/server/mapping/shared.ts";
import { type FrameScheduler, ServerWorkspaceSource } from "../../src/data/server/server-source.ts";
import type { RevisionChange } from "../../src/data/source.ts";
import { experimentEnded } from "../../src/data/status-sets.ts";
import type {
  AgentActivity,
  ExperimentProgress,
  ExperimentResults,
  ModelDocument,
  RunFrame,
} from "../../src/data/types.ts";
import { experimentNotice } from "../../src/workspace/task-notices.ts";
import { connect, startTestServer, type TestServer } from "./harness.ts";

let server: TestServer | null = null;
let client: ServerClient | null = null;
afterEach(async () => {
  client?.close();
  await server?.stop();
  server = null;
  client = null;
});

/** Animation frames driven by the test: `tick(ms)` runs the frame callbacks scheduled so far. */
function manualFrames() {
  let queued: ((ts: number) => void)[] = [];
  let now = 0;
  const schedule: FrameScheduler = (cb) => {
    queued.push(cb);
    return () => {
      queued = queued.filter((x) => x !== cb);
    };
  };
  return {
    schedule,
    tick(ms: number) {
      now += ms;
      const run = queued;
      queued = [];
      for (const cb of run) cb(now);
    },
  };
}

async function setup() {
  server = await startTestServer();
  client = connect(server.endpoint);
  const frames = manualFrames();
  const source = new ServerWorkspaceSource(client, { scheduleFrame: frames.schedule });
  const loaded = await source.loadProject();
  return { server, source, frames, loaded };
}

function withAssemblyServers(doc: ModelDocument, servers: number): ModelDocument {
  const assembly = doc.blocks.proc_assembly;
  if (assembly?.kind !== "processor") throw new Error("sample changed");
  return { ...doc, blocks: { ...doc.blocks, proc_assembly: { ...assembly, servers } } };
}

/** Resolves with the first value `subscribe` delivers that satisfies `ok`. */
function until<T>(subscribe: (l: (v: T) => void) => () => void, ok: (v: T) => boolean): Promise<T> {
  return new Promise((resolve) => {
    let off: (() => void) | null = null;
    let done = false;
    off = subscribe((v) => {
      if (done || !ok(v)) return;
      done = true;
      queueMicrotask(() => off?.());
      resolve(v);
    });
  });
}

describe("ServerWorkspaceSource against a real server", () => {
  it("loads the server's project as the editor document", async () => {
    const { loaded } = await setup();
    expect(loaded.project.name).toBe("Production line");
    expect(loaded.project.scenarios.map((s) => s.id)).toEqual([
      "baseline",
      "assembly_three_stations",
      "faster_repair",
    ]);
    expect(loaded.document.blocks.proc_cutting?.kind).toBe("processor");
  });

  it("reads scenario parameters from the model as edited now, nested paths included", async () => {
    const { source, loaded } = await setup();
    const assembly = loaded.document.blocks.proc_assembly;
    if (assembly?.kind !== "processor") throw new Error("fixture changed");
    const edited = {
      ...loaded.document,
      blocks: { ...loaded.document.blocks, proc_assembly: { ...assembly, servers: 5 } },
    };
    expect(source.parameterValue(loaded.document, "proc_assembly", "capacity")).toBe("2");
    expect(source.parameterValue(edited, "proc_assembly", "capacity")).toBe("5");
    // The editor keeps only downtime means; the model's distribution must still read as modelled.
    expect(source.parameterValue(edited, "proc_cutting", "downtime.timeToRepair")).toBe(
      "triangular(10, 20, 45) min",
    );
    expect(source.parameterValue(edited, "nope", "capacity")).toBeNull();
  });

  it("writes distribution overrides in their parameter order, whatever the file's key order", async () => {
    const { loaded } = await setup();
    const repair = loaded.project.scenarios.find((s) => s.id === "faster_repair");
    expect(repair?.overrides[0]?.value).toBe("triangular(5, 10, 22) min");
  });

  it("saves an edit as model.apply and the server's model follows", async () => {
    const { source, loaded, server } = await setup();
    const doc = loaded.document;
    const assembly = doc.blocks.proc_assembly;
    if (assembly?.kind !== "processor") throw new Error("sample changed");
    const edited = {
      ...doc,
      blocks: { ...doc.blocks, proc_assembly: { ...assembly, servers: 3 } },
    };
    const { revision } = await source.save(edited, loaded.project.revision);
    expect(revision).toBeGreaterThan(loaded.project.revision);
    const model = server.session.requireDoc().files.project.model;
    expect(model.objects.find((o) => o.id === "proc_assembly")).toMatchObject({ capacity: 3 });
    await expect(source.save(edited, loaded.project.revision)).rejects.toMatchObject({
      code: "conflict",
    });
  });

  it("says a bundled sample was not written anywhere until it is saved to a folder", async () => {
    const { source, loaded } = await setup();
    const edited = withAssemblyServers(loaded.document, 3);
    const synced = await source.save(edited, loaded.project.revision);
    expect(synced.savedTo).toBeNull();
    const dir = await mkdtemp(join(tmpdir(), "torvel-save-"));
    try {
      const saved = await source.save(edited, synced.revision, { dir });
      expect(saved.savedTo).toBe(dir);
      expect(source.location()).toBe(dir);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("opens another project, a blank one or a sample on the server, and lists recent folders", async () => {
    const root = await mkdtemp(join(tmpdir(), "torvel-switch-"));
    try {
      const recent = new RecentProjects(join(root, "recent.json"));
      server = await startTestServer({ session: createSession({ recent }) });
      client = connect(server.endpoint);
      const source = new ServerWorkspaceSource(client, { scheduleFrame: manualFrames().schedule });
      const loaded = await source.loadProject();
      const projects = source.projects;
      const dir = join(root, "line");
      await source.save(loaded.document, loaded.project.revision, { dir });
      // Unsaved edits on the server are discarded: the GUI asked the user before switching.
      await source.keepRecoveryCopy(withAssemblyServers(loaded.document, 5));
      await projects.open({ kind: "new", name: "Line 2" });
      expect(server.session.requireDoc().files.project.name).toBe("Line 2");
      await projects.open({ kind: "sample", name: "warehouse" });
      expect(server.session.requireDoc().dir).toBeNull();
      const opened = await projects.open({ kind: "folder", path: dir });
      expect(opened.dir).toBe(dir);
      expect(source.location()).toBe(dir);
      expect((await projects.recent()).map((p) => [p.path, p.exists])).toEqual([[dir, true]]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("keeps a recovery copy of edits the user chose not to save", async () => {
    const root = await mkdtemp(join(tmpdir(), "torvel-recovery-"));
    try {
      const store = new RecoveryStore(join(root, "recovery"));
      server = await startTestServer({
        session: createSession({ recovery: { store, autosaveDelayMs: 0 } }),
      });
      client = connect(server.endpoint);
      const source = new ServerWorkspaceSource(client, { scheduleFrame: manualFrames().schedule });
      const loaded = await source.loadProject();
      const dir = join(root, "project");
      const saved = await source.save(loaded.document, loaded.project.revision, { dir });
      await source.keepRecoveryCopy(withAssemblyServers(loaded.document, 4));
      await server.session.flushAutosave();
      const recovery = await store.read(dir);
      const assembly = recovery?.project.model.objects.find((o) => o.id === "proc_assembly");
      expect(assembly).toMatchObject({ capacity: 4 });
      expect(recovery?.revision).toBeGreaterThan(saved.revision);
      // Opening the recovery copy shows it as unsaved: it is not what the folder holds.
      expect(loaded.unsaved).toBe(false);
      await source.projects.open({ kind: "folder", path: dir, recover: true });
      const reloaded = await new ServerWorkspaceSource(client, {
        scheduleFrame: manualFrames().schedule,
      }).loadProject();
      expect(reloaded.unsaved).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("refuses to save over a change another actor made", async () => {
    const { source, loaded, server } = await setup();
    const changed = until<string | null>(
      (l) => source.subscribeRemoteChanges(l),
      (c) => c !== null,
    );
    await server.session.dispatch(
      "model.apply",
      {
        expectedRevision: server.session.revision,
        ops: [{ op: "set_parameter", objectId: "pool_operators", path: ["capacity"], value: 4 }],
      },
      { kind: "cli" },
    );
    expect(await changed).toContain("cli");
    await expect(source.save(loaded.document, loaded.project.revision)).rejects.toMatchObject({
      code: "conflict",
    });
  });

  it("announces revision changes, telling the editor's own writes from other actors'", async () => {
    const { source, loaded, server } = await setup();
    const seen: RevisionChange[] = [];
    const off = source.subscribeRevision((c) => seen.push(c));
    const external = until<RevisionChange>(
      (l) => source.subscribeRevision(l),
      (c) => !c.own,
    );
    const assembly = loaded.document.blocks.proc_assembly;
    if (assembly?.kind !== "processor") throw new Error("sample changed");
    await source.save(
      {
        ...loaded.document,
        blocks: { ...loaded.document.blocks, proc_assembly: { ...assembly, servers: 3 } },
      },
      loaded.project.revision,
    );
    await server.session.dispatch(
      "model.apply",
      {
        expectedRevision: server.session.revision,
        ops: [{ op: "set_parameter", objectId: "pool_operators", path: ["capacity"], value: 4 }],
      },
      { kind: "cli" },
    );
    const change = await external;
    off();
    expect(change).toMatchObject({ own: false, revision: server.session.revision });
    expect(change.actor).toContain("cli");
    expect(seen.some((c) => c.own && c.actor === "gui")).toBe(true);
  });

  it("validates through the server and maps issues to editor blocks", async () => {
    const { source, loaded } = await setup();
    const doc = loaded.document;
    const broken = {
      ...doc,
      connections: doc.connections.filter((c) => c.from !== "proc_inspection"),
    };
    const problems = await source.validate(broken);
    expect(problems.some((p) => p.object === "proc_inspection" && p.severity === "error")).toBe(
      true,
    );
  });

  it("a step asked for while an advance is in flight runs once that advance lands", async () => {
    const { source, loaded, frames } = await setup();
    const running = until<RunFrame | null>(
      (l) => source.subscribeRun(l),
      (f) => f?.status === "running",
    );
    source.setRunSpeed(1000);
    source.startRun(loaded.document, { scenario: "baseline", horizonSeconds: 8 * 3600, seed: 7 });
    await running;
    // The frame loop starts once the first playback call has returned.
    await new Promise<void>((resolve) => setImmediate(resolve));
    frames.tick(50); // the loop's first frame only sets its clock
    frames.tick(50); // sends an advance; it is in flight now
    // The advance lands paused (its frame), then the step adds one more event.
    let landed: number | null = null;
    const stepped = until<RunFrame | null>(
      (l) => source.subscribeRun(l),
      (f) => {
        if (f?.status !== "paused") return false;
        if (landed === null) {
          landed = f.events;
          return false;
        }
        return f.events > landed;
      },
    );
    source.stepRun();
    expect((await stepped)?.status).toBe("paused");
  });

  it("drops a queued step when a seek follows it, so the playhead stops where it was put", async () => {
    // Regression: a step queued behind an in-flight advance survived a later seek and ran after
    // it, leaving the run one event past the scrub target.
    const { source, loaded, frames } = await setup();
    if (client === null) throw new Error("no client");
    const real = client.call.bind(client);
    const sent: string[] = [];
    let open = 0;
    vi.spyOn(client, "call").mockImplementation(((command: string, input: never) => {
      sent.push(command);
      open++;
      return real(command as never, input).finally(() => open--);
    }) as ServerClient["call"]);
    const running = until<RunFrame | null>(
      (l) => source.subscribeRun(l),
      (f) => f?.status === "running",
    );
    source.setRunSpeed(1000);
    source.startRun(loaded.document, { scenario: "baseline", horizonSeconds: 8 * 3600, seed: 7 });
    await running;
    await new Promise<void>((resolve) => setImmediate(resolve));
    frames.tick(50);
    frames.tick(50); // an advance is in flight now
    source.stepRun();
    sent.length = 0;
    source.seekRun(600);
    // Settled: nothing in flight once the queue has had its turn.
    const deadline = Date.now() + 10_000;
    while (open > 0 && Date.now() < deadline) {
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
    expect(open).toBe(0);
    expect(sent.filter((c) => c === "simulation.step" || c === "simulation.advance")).toEqual([
      "simulation.advance",
    ]);
  });

  it("runs from real snapshots: frames advance with the animation clock and stop cleanly", async () => {
    const { source, loaded, frames } = await setup();
    const first = until<RunFrame | null>(
      (l) => source.subscribeRun(l),
      (f) => f !== null,
    );
    source.setRunSpeed(1000);
    source.startRun(loaded.document, { scenario: "baseline", horizonSeconds: 8 * 3600, seed: 7 });
    expect((await first)?.time).toBe(0);

    let latest: RunFrame | null = null;
    source.subscribeRun((f) => {
      latest = f;
    });
    // Animation frames 50 ms apart until the playback passes one model minute.
    for (let i = 0; i < 200 && ((latest as RunFrame | null)?.time ?? 0) <= 60; i++) {
      frames.tick(50);
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
    const frame = latest as RunFrame | null;
    if (frame === null) throw new Error("no frame");
    expect(frame.status).toBe("running");
    expect(frame.time).toBeGreaterThan(60);
    expect(keyed(frame.blocks).proc_cutting?.capacity).toBe(1);
    expect(frame.kpis.arrived).toBeGreaterThan(0);

    source.pauseRun();
    const stepped = until<RunFrame | null>(
      (l) => source.subscribeRun(l),
      (f) => f !== null && f.events > frame.events,
    );
    source.stepRun();
    expect((await stepped)?.status).toBe("paused");

    // Stop keeps the run's last numbers under "Stopped" until the next Run.
    const before = latest as RunFrame | null;
    const stopped = until<RunFrame | null>(
      (l) => source.subscribeRun(l),
      (f) => f?.status === "cancelled",
    );
    source.stopRun();
    const last = await stopped;
    expect(last?.time).toBe(before?.time);
    expect(last?.kpis).toEqual(before?.kpis);
    expect(last?.events).toBe(before?.events);
    // A new run replaces it.
    const restarted = until<RunFrame | null>(
      (l) => source.subscribeRun(l),
      (f) => f?.status === "starting",
    );
    source.startRun(loaded.document, { scenario: "baseline", horizonSeconds: 3600, seed: 7 });
    expect((await restarted)?.time).toBe(0);
    source.stopRun();
  });

  it("plays a run to its horizon and ends Finished, not failed", async () => {
    const { source, loaded, frames } = await setup();
    source.setRunSpeed("virtual");
    let latest: RunFrame | null = null;
    source.subscribeRun((f) => {
      latest = f;
    });
    // With an unsaved edit, as the GUI runs: the model syncs to the server first.
    const cutting = loaded.document.blocks.proc_cutting;
    if (cutting?.kind !== "processor") throw new Error("sample changed");
    const edited = {
      ...loaded.document,
      blocks: { ...loaded.document.blocks, proc_cutting: { ...cutting, servers: 2 } },
    };
    source.startRun(edited, { scenario: "baseline", horizonSeconds: 8 * 3600, seed: 7 });
    for (let i = 0; i < 2000; i++) {
      const s = (latest as RunFrame | null)?.status;
      if (s === "completed" || s === "failed") break;
      frames.tick(16);
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
    const end = latest as RunFrame | null;
    expect(end?.failure?.message ?? "").toBe("");
    expect(end?.status).toBe("completed");
  }, 30_000);

  it("fails a run whose server stops answering instead of freezing on Running", async () => {
    server = await startTestServer();
    client = connect(server.endpoint);
    const frames = manualFrames();
    const source = new ServerWorkspaceSource(client, {
      scheduleFrame: frames.schedule,
      runCallTimeoutMs: 50,
    });
    const loaded = await source.loadProject();
    source.setRunSpeed(1000);
    const running = until<RunFrame | null>(
      (l) => source.subscribeRun(l),
      (f) => f?.status === "running",
    );
    source.startRun(loaded.document, { scenario: "baseline", horizonSeconds: 3600, seed: 7 });
    await running;
    // The socket stays open, but playback calls never get an answer (a hung server).
    const call = client.call.bind(client);
    client.call = ((command: string, input: never, options?: never) =>
      command === "simulation.advance"
        ? new Promise(() => {})
        : call(command as never, input, options)) as typeof client.call;
    const failed = until<RunFrame | null>(
      (l) => source.subscribeRun(l),
      (f) => f?.status === "failed",
    );
    let done = false;
    void failed.then(() => {
      done = true;
    });
    // Drive frames until the playback call times out and the run reports it.
    await vi.waitFor(
      () => {
        frames.tick(16);
        expect(done).toBe(true);
      },
      { timeout: 3000, interval: 5 },
    );
    expect((await failed)?.failure?.reason).toBe("timeout");
  });

  it("streams the run's history and seeks back to the state the first pass had", async () => {
    const { source, loaded, frames } = await setup();
    source.setRunSpeed("virtual");
    source.startRun(loaded.document, { scenario: "baseline", horizonSeconds: 8 * 3600, seed: 7 });
    let latest: RunFrame | null = null;
    source.subscribeRun((f) => {
      latest = f;
    });
    const seen = new Map<number, RunFrame>();
    for (let i = 0; i < 400 && ((latest as RunFrame | null)?.time ?? 0) < 3600; i++) {
      frames.tick(16);
      await new Promise<void>((resolve) => setImmediate(resolve));
      const f = latest as RunFrame | null;
      if (f !== null) seen.set(f.time, f);
    }
    source.pauseRun();
    const reached = latest as RunFrame | null;
    if (reached === null) throw new Error("no frame");
    expect(reached.horizon).toBe(8 * 3600);
    expect(reached.warmup).toBe(0);

    const pushed = await until<HistoryView>(
      (l) => source.subscribeHistory(l),
      (v) => (v.history?.nowMs ?? 0) >= reached.time * 1000,
    );
    expect(await source.fetchHistory({ fromMs: 0 })).toMatchObject({
      objects: pushed.history?.objects,
      system: pushed.history?.system,
    });

    const earlier = [...seen.values()].find((f) => f.time > 0 && f.time < reached.time / 2);
    if (earlier === undefined) throw new Error("no earlier frame");
    const back = until<RunFrame | null>(
      (l) => source.subscribeRun(l),
      (f) => f?.time === earlier.time,
    );
    source.seekRun(earlier.time);
    const replayed = await back;
    expect(replayed?.status).toBe("paused");
    expect(replayed?.events).toBe(earlier.events);
    expect(replayed?.entities).toEqual(earlier.entities);
    expect(
      Object.fromEntries(Object.entries(replayed?.blocks ?? {}).map(([k, b]) => [k, b.state])),
    ).toEqual(Object.fromEntries(Object.entries(earlier.blocks).map(([k, b]) => [k, b.state])));
    source.stopRun();
  });

  it("reports agent commands and pending approvals as activity", async () => {
    const { source, server } = await setup();
    await source.getAgentActivity();
    const seen = until<readonly AgentActivity[]>(
      (l) => source.subscribeAgentActivity(l),
      (a) => a.some((x) => x.command === "model.inspect"),
    );
    await server.session.dispatch("model.inspect", {}, { kind: "mcp", client: "claude" });
    const activity = await seen;
    expect(activity[0]).toMatchObject({ agent: "claude", status: "applied", scope: "read" });
  });

  it("loads the paged audit log as activity, newest first", async () => {
    const { source, server } = await setup();
    const claude = { kind: "mcp", client: "claude" } as const;
    await server.session.dispatch("model.inspect", {}, claude);
    await server.session.dispatch("model.validate", {}, claude);
    const activity = await source.getAgentActivity();
    expect(activity.map((a) => a.command).slice(0, 2)).toEqual(["model.validate", "model.inspect"]);
  });

  it("runs an experiment with progress, then publishes its results", async () => {
    const { source, loaded } = await setup();
    const def = {
      ...(await source.getExperiment()),
      replications: 2,
      // A full day, so the night off shift shows in the state shares.
      horizon: { value: 24, unit: "h" as const },
      warmup: { value: 0, unit: "h" as const },
    };
    const done = until<ExperimentProgress>(
      (l) => source.subscribeExperiment(l),
      (p) => p.status === "completed",
    );
    const published = until<ExperimentResults | null>(
      (l) => source.subscribeResults(l),
      (r) => r !== null,
    );
    const statuses: string[] = [];
    source.subscribeExperiment((p) => {
      if (statuses.at(-1) !== p.status) statuses.push(p.status);
      if (p.status === "running") expect(p.workers).toBeGreaterThanOrEqual(1);
    });
    source.runExperiment(def, loaded.document);
    const progress = await done;
    // Heard at once, then the job, then the results read, and only then "completed".
    expect(statuses[0]).toBe("idle");
    expect(statuses[1]).toBe("starting");
    expect(statuses.slice(-2)).toEqual(["summarizing", "completed"]);
    if (progress.status !== "completed") throw new Error(`experiment ${progress.status}`);
    expect(progress.total).toBe(6);
    expect(progress.completed).toBe(6);
    expect(progress.arms.every((a) => a.done === a.total)).toBe(true);

    const results = await published;
    if (results === null) throw new Error("no results");
    expect(results.scenarios.map((s) => s.scenario)).toEqual([
      "baseline",
      "assembly_three_stations",
      "faster_repair",
    ]);
    const throughput = results.scenarios[0]?.values.throughput ?? [];
    expect(throughput).toHaveLength(2);
    expect(throughput.every((x) => x > 0)).toBe(true);
    // Only the declared objective gets a verdict; the others are reported.
    expect(results.kpis.find((k) => k.key === "throughput")?.objective).toBe("maximize");
    expect(results.kpis.find((k) => k.key === "wip")?.objective).toBeNull();
    // Real per-state shares and a bounded WIP series.
    const cutting = results.scenarios[0]?.utilizationByBlock.find((b) => b.block === "Cutting");
    expect(cutting?.busy).toBeGreaterThan(0);
    expect(cutting?.offShift).toBeGreaterThan(0);
    // Per-replication busy shares by block id, paired with the KPIs, for significance tests.
    const cuttingReps = results.scenarios[0]?.busyByBlock.proc_cutting ?? [];
    expect(cuttingReps).toHaveLength(2);
    expect(cuttingReps.reduce((x, y) => x + y, 0) / 2).toBeCloseTo(cutting?.busy ?? Number.NaN);
    const wip = results.scenarios[0]?.wipSeries ?? [];
    expect(wip.length).toBeGreaterThan(0);
    expect(wip.length).toBeLessThanOrEqual(120);
  });

  // The bug: an experiment an agent started over MCP or the CLI never reached the app, so the
  // app showed no progress and no notice when it finished.
  it("follows an experiment an agent started: progress, results and the finished notice", async () => {
    const { source, server } = await setup();
    server.session.agentPolicy = policy(["run"]);
    const progress: ExperimentProgress[] = [];
    const done = until<ExperimentProgress>(
      (l) => source.subscribeExperiment(l),
      (p) => p.status === "completed",
    );
    const published = until<ExperimentResults | null>(
      (l) => source.subscribeResults(l),
      (r) => r !== null,
    );
    source.subscribeExperiment((p) => progress.push(p));
    const started = await server.session.dispatch(
      "experiment.run",
      {
        definition: {
          name: "Agent's comparison",
          baseline: "baseline",
          candidates: [{ id: "faster_repair", scenario: "faster_repair" }],
          horizon: { value: 4, unit: "h" },
          warmup: { value: 0, unit: "h" },
          replications: 2,
          metrics: [{ scope: "system", metric: "throughputPerHour" }],
        },
      },
      { kind: "mcp", client: "claude" },
    );
    expect(started.ok).toBe(true);
    const end = await done;
    if (end.status !== "completed") throw new Error(`experiment ${end.status}`);
    expect(end.completed).toBe(4);
    expect(end.arms.map((a) => [a.scenario, a.done])).toEqual([
      ["baseline", 2],
      ["faster_repair", 2],
    ]);
    const results = await published;
    expect(results?.scenarios.map((s) => s.scenario)).toEqual(["baseline", "faster_repair"]);
    // The agent's own settings, not the editor's: the Experiments header shows these.
    const agentSettings = {
      scenarios: ["baseline", "faster_repair"],
      replications: 2,
      horizon: { value: 4, unit: "h" },
      warmup: { value: 0, unit: "h" },
      seeds: [1, 2],
    };
    for (const p of progress) if (p.status !== "idle") expect(p.settings).toEqual(agentSettings);
    expect(results?.settings).toEqual(agentSettings);
    // The app's notice logic, fed the stream the app sees, says it finished and offers Results.
    const notices = progress.flatMap((p, i) => {
      const n = i === 0 ? null : experimentNotice(progress[i - 1] as ExperimentProgress, p);
      return n === null ? [] : [n];
    });
    expect(notices.map((n) => [n.outcome, n.action])).toEqual([["finished", "results"]]);
  });

  it.each(["baseline", "faster_repair"])(
    "a finished experiment on baseline %s counts every arm and is not stale",
    async (baseline) => {
      const { source, server } = await setup();
      server.session.agentPolicy = policy(["read", "write", "run"]);
      const agent = { kind: "mcp", client: "claude" } as const;
      // The agent's flow: add a scenario, then compare it on the scenario it builds on.
      const created = await server.session.dispatch(
        "scenario.create",
        {
          expectedRevision: server.session.revision,
          copyFrom: "faster_repair",
          scenario: {
            id: "repair_three",
            name: "Faster repair, third station",
            patches: [{ objectId: "proc_assembly", path: ["capacity"], value: 3 }],
          },
        },
        agent,
      );
      expect(created.ok).toBe(true);
      const done = until<ExperimentProgress>(
        (l) => source.subscribeExperiment(l),
        (p) => p.status === "completed",
      );
      const published = until<ExperimentResults | null>(
        (l) => source.subscribeResults(l),
        (r) => r !== null,
      );
      const started = await server.session.dispatch(
        "experiment.run",
        {
          definition: {
            name: "Agent's comparison",
            baseline,
            candidates: [{ id: "repair_three", scenario: "repair_three" }],
            horizon: { value: 4, unit: "h" },
            warmup: { value: 0, unit: "h" },
            replications: 2,
            metrics: [{ scope: "system", metric: "throughputPerHour" }],
          },
        },
        agent,
      );
      expect(started.ok).toBe(true);
      const end = await done;
      if (end.status !== "completed") throw new Error(`experiment ${end.status}`);
      expect(end.arms.map((a) => [a.scenario, a.done, a.total])).toEqual([
        [baseline, 2, 2],
        ["repair_three", 2, 2],
      ]);
      const results = await published;
      if (results === null) throw new Error("no results");
      const { document, project } = await source.loadProject();
      expect(source.modelHash(document)).toBe(results.provenance.modelHash);
      // Results names each arm as the toolbar names the scenario it ran, the baseline included.
      const toolbar = new Map(project.scenarios.map((s) => [s.id, s.name]));
      expect(results.scenarios.map((s) => s.name)).toEqual([
        toolbar.get(baseline),
        "Faster repair, third station",
      ]);
    },
  );

  it("finishes its own experiment first, then follows one an agent started meanwhile", async () => {
    const { source, server, loaded } = await setup();
    server.session.agentPolicy = policy(["run"]);
    const statuses: string[] = [];
    source.subscribeExperiment((p) => statuses.push(p.status));
    const def = {
      ...(await source.getExperiment()),
      replications: 2,
      horizon: { value: 4, unit: "h" as const },
      warmup: { value: 0, unit: "h" as const },
    };
    const both = until<ExperimentProgress>(
      (l) => source.subscribeExperiment(l),
      (p) => p.status === "completed" && p.arms.length === 2,
    );
    source.runExperiment(def, loaded.document);
    const theirs = await server.session.dispatch(
      "experiment.run",
      {
        definition: {
          name: "Agent's comparison",
          baseline: "baseline",
          candidates: [{ id: "faster_repair", scenario: "faster_repair" }],
          horizon: { value: 4, unit: "h" },
          warmup: { value: 0, unit: "h" },
          replications: 2,
          metrics: [{ scope: "system", metric: "throughputPerHour" }],
        },
      },
      { kind: "mcp", client: "claude" },
    );
    expect(theirs.ok).toBe(true);
    await both;
    // Each experiment ends once, in order: the editor's three arms, then the agent's two.
    expect(statuses.filter((s) => s === "completed")).toHaveLength(2);
  });

  // The bug: a cancel at ~10 % read "Cancelled after 600 of 600" with every meter full, because
  // cancelled replications counted as done and arms were filled in order from that total.
  it("says how many replications really finished when an experiment is cancelled", async () => {
    const { source, loaded } = await setup();
    const def = {
      ...(await source.getExperiment()),
      replications: 400,
      horizon: { value: 200, unit: "h" as const },
    };
    const seen: ExperimentProgress[] = [];
    source.subscribeExperiment((p) => seen.push(p));
    const progressed = until<ExperimentProgress>(
      (l) => source.subscribeExperiment(l),
      (p) => p.status === "running" && p.completed >= 2,
    );
    const ended = until<ExperimentProgress>((l) => source.subscribeExperiment(l), experimentEnded);
    source.runExperiment(def, loaded.document);
    await progressed;
    source.cancelExperiment();
    const end = await ended;
    if (end.status !== "cancelled") throw new Error(`experiment ${end.status}`);
    expect(end.completed).toBeGreaterThan(0);
    expect(end.completed).toBeLessThan(end.total / 2);
    expect(end.arms.reduce((n, a) => n + a.done, 0)).toBe(end.completed);
    for (const p of seen)
      if (p.status !== "idle") expect(p.arms.reduce((n, a) => n + a.done, 0)).toBe(p.completed);
  });

  it("cancels an experiment that was still starting once the server has its job", async () => {
    const { source, loaded } = await setup();
    const def = { ...(await source.getExperiment()), replications: 2000 };
    const ended = until<ExperimentProgress>((l) => source.subscribeExperiment(l), experimentEnded);
    source.runExperiment(def, loaded.document);
    source.cancelExperiment();
    const end = await ended;
    if (end.status !== "cancelled") throw new Error(`experiment ${end.status}`);
    expect(end.completed).toBeLessThan(end.total);
  });

  it("reports an experiment the server refuses as failed with its message, never as cancelled", async () => {
    const { source, loaded } = await setup();
    const def = { ...(await source.getExperiment()), baseline: "no_such_scenario" };
    const ended = until<ExperimentProgress>((l) => source.subscribeExperiment(l), experimentEnded);
    source.runExperiment(def, loaded.document);
    const progress = await ended;
    expect(progress.status).toBe("failed");
    if (progress.status === "failed") expect(progress.message).not.toBe("");
  });

  it("says a run is starting at once, and why a run failed", async () => {
    const { source, loaded } = await setup();
    const frames: RunFrame[] = [];
    source.subscribeRun((f) => {
      if (f) frames.push(f);
    });
    const failed = until<RunFrame | null>(
      (l) => source.subscribeRun(l),
      (f) => f?.status === "failed",
    );
    source.startRun(loaded.document, { scenario: "no_such_scenario", horizonSeconds: 60, seed: 1 });
    expect(frames[0]?.status).toBe("starting");
    const frame = await failed;
    if (frame?.status !== "failed") throw new Error("run did not fail");
    expect(frame.failure.reason).toBe("rejected");
    expect(frame.failure.message).toMatch(/no_such_scenario/);
  });

  // The bug: a call made after the connection dropped waited for a reconnect that never came,
  // so the run (and an experiment) said "Running" for ever beside "Offline".
  it("fails a live run and experiment when the connection to the server is lost", async () => {
    const { server, source, frames, loaded } = await setup();
    const running = until<RunFrame | null>(
      (l) => source.subscribeRun(l),
      (f) => f?.status === "running",
    );
    source.startRun(loaded.document, { scenario: "baseline", horizonSeconds: 8 * 3600, seed: 7 });
    await running;
    const def = { ...(await source.getExperiment()), replications: 2000 };
    const expRunning = until<ExperimentProgress>(
      (l) => source.subscribeExperiment(l),
      (p) => p.status === "running",
    );
    source.runExperiment(def, loaded.document);
    await expRunning;

    const runFailed = until<RunFrame | null>(
      (l) => source.subscribeRun(l),
      (f) => f?.status === "failed",
    );
    const expEnded = until<ExperimentProgress>(
      (l) => source.subscribeExperiment(l),
      experimentEnded,
    );
    await server.stop();
    frames.tick(50);
    const frame = await runFailed;
    if (frame?.status !== "failed") throw new Error("run did not fail");
    expect(frame.failure.reason).toBe("disconnected");
    expect((await expEnded).status).toBe("failed");
  });

  it("runs experiments on the editor's model, unsaved edits included, and says which model", async () => {
    const { source, loaded, server } = await setup();
    const assembly = loaded.document.blocks.proc_assembly;
    if (assembly?.kind !== "processor") throw new Error("sample changed");
    const edited = {
      ...loaded.document,
      blocks: { ...loaded.document.blocks, proc_assembly: { ...assembly, servers: 3 } },
    };
    const def = {
      ...(await source.getExperiment()),
      candidates: [],
      replications: 2,
      horizon: { value: 4, unit: "h" as const },
      warmup: { value: 0, unit: "h" as const },
    };
    const published = until<ExperimentResults | null>(
      (l) => source.subscribeResults(l),
      (r) => r !== null,
    );
    source.runExperiment(def, edited);
    const results = await published;
    if (results === null) throw new Error("no results");
    const model = server.session.requireDoc().files.project.model;
    expect(model.objects.find((o) => o.id === "proc_assembly")).toMatchObject({ capacity: 3 });
    expect(results.provenance.revision).toBe(server.session.revision);
    // The results describe the edited model, not the loaded one.
    expect(source.modelHash(edited)).toBe(results.provenance.modelHash);
    expect(source.modelHash(loaded.document)).not.toBe(results.provenance.modelHash);
  });

  it("follows another actor's change live and can keep the editor's own edits on top", async () => {
    const { source, loaded, server } = await setup();
    const collab = source.collaboration;
    const cutting = loaded.document.blocks.proc_cutting;
    if (cutting?.kind !== "processor") throw new Error("sample changed");
    const mine = {
      ...loaded.document,
      blocks: { ...loaded.document.blocks, proc_cutting: { ...cutting, servers: 2 } },
    };
    expect(collab.hasLocalEdits(loaded.document)).toBe(false);
    expect(collab.hasLocalEdits(mine)).toBe(true);
    const external = until<RevisionChange>(
      (l) => source.subscribeRevision(l),
      (c) => !c.own,
    );
    await server.session.dispatch(
      "model.apply",
      {
        expectedRevision: server.session.revision,
        ops: [{ op: "set_parameter", objectId: "proc_assembly", path: ["capacity"], value: 3 }],
      },
      { kind: "cli" },
    );
    await external;
    const remote = await collab.remote();
    expect(remote.changes).toHaveLength(1);
    expect(remote.changes[0]?.diff.some((d) => d.object === "Assembly")).toBe(true);
    const theirs = remote.document.blocks.proc_assembly;
    expect(theirs?.kind === "processor" && theirs.servers).toBe(3);

    const merged = await collab.keepMine(mine);
    const both = server.session.requireDoc().files.project.model.objects;
    expect(both.find((o) => o.id === "proc_assembly")).toMatchObject({ capacity: 3 });
    expect(both.find((o) => o.id === "proc_cutting")).toMatchObject({ capacity: 2 });
    expect(merged.changes).toHaveLength(0);
    expect(collab.hasLocalEdits(merged.document)).toBe(false);
    await expect(source.save(merged.document, merged.project.revision)).resolves.toBeDefined();
  });

  it("accepts an agent's pending edit and undoes that one transaction", async () => {
    const { source, server } = await setup();
    const agents = source.agents;
    const { token } = await agents.createToken("claude", ["read", "write"], ["write"]);
    expect(agents.connectCommand(token)).toBe(
      `torvel mcp --connect ${server.endpoint.url} --token ${token}`,
    );
    expect(agents.connectCommand(token, "codex")).toBe(
      `torvel mcp setup codex --connect ${server.endpoint.url} --token ${token}`,
    );
    await source.getAgentActivity();
    const pending = until<readonly AgentActivity[]>(
      (l) => agents.subscribeActivity(l),
      (a) => a.some((x) => x.status === "proposed"),
    );
    const actor = { kind: "mcp" as const, client: "claude" };
    const parked = server.session.dispatch(
      "model.apply",
      {
        expectedRevision: server.session.revision,
        ops: [{ op: "set_parameter", objectId: "proc_assembly", path: ["capacity"], value: 3 }],
      },
      actor,
    );
    void parked.catch(() => null);
    const proposal = (await pending).find((a) => a.status === "proposed");
    if (proposal === undefined) throw new Error("no proposal");
    expect(proposal.diff).toContainEqual(expect.objectContaining({ object: "Assembly" }));

    const applied = until<readonly AgentActivity[]>(
      (l) => agents.subscribeActivity(l),
      (a) => a.some((x) => x.status === "applied" && x.revision !== null),
    );
    await agents.accept(proposal.id);
    const change = (await applied).find((a) => a.revision !== null);
    if (change?.revision == null) throw new Error("no revertable change");
    const capacity = () =>
      server.session.requireDoc().files.project.model.objects.find((o) => o.id === "proc_assembly");
    expect(capacity()).toMatchObject({ capacity: 3 });

    const reverted = until<readonly AgentActivity[]>(
      (l) => agents.subscribeActivity(l),
      (a) => a.some((x) => x.id === change.id && x.status === "reverted"),
    );
    await agents.revert(change.revision);
    await reverted;
    expect(capacity()).not.toMatchObject({ capacity: 3 });
  });
});
