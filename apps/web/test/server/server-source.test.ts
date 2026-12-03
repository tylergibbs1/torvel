import { afterEach, describe, expect, it } from "vitest";
import type { ServerClient } from "../../src/data/server/client.ts";
import { keyed } from "../../src/data/server/mapping/shared.ts";
import { type FrameScheduler, ServerWorkspaceSource } from "../../src/data/server/server-source.ts";
import type { RevisionChange } from "../../src/data/source.ts";
import type {
  AgentActivity,
  ExperimentProgress,
  ExperimentResults,
  RunFrame,
} from "../../src/data/types.ts";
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

    const stopped = until<RunFrame | null>(
      (l) => source.subscribeRun(l),
      (f) => f === null,
    );
    source.stopRun();
    expect(await stopped).toBeNull();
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
    source.runExperiment(def, loaded.document);
    const progress = await done;
    expect(progress.replications).toHaveLength(6);
    expect(progress.replications.every((r) => r.status === "done")).toBe(true);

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
    const wip = results.scenarios[0]?.wipSeries ?? [];
    expect(wip.length).toBeGreaterThan(0);
    expect(wip.length).toBeLessThanOrEqual(120);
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
      `unbuilt mcp --connect ${server.endpoint.url} --token ${token}`,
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
