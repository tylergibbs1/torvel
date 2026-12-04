import { ExperimentDefinition, Layout, Project } from "@torvel/contracts";
import { loadSample, REFERENCE_FIXTURES, SAMPLE_NAMES } from "@torvel/fixtures";
import { afterEach, describe, expect, it } from "vitest";
import {
  createInProcessExecutor,
  planExperiment,
  type ReplicationExecutor,
  startExperiment,
} from "../src/index.ts";
import { HEADERS, signRequest } from "../src/remote/auth.ts";
import {
  type ConnectedWorker,
  createRemoteExecutor,
  helloWorker,
  newWorkerKey,
  parseWorkerKey,
  startWorkerServer,
  type WorkerKey,
  type WorkerServer,
} from "../src/remote/index.ts";
import { modelFingerprint, PATHS, sourceKey } from "../src/remote/protocol.ts";
import { lineDefinition, productionLine, run, THROUGHPUT } from "./helpers.ts";

const key = (): WorkerKey => {
  const k = parseWorkerKey(newWorkerKey());
  if (k === null) throw new Error("newWorkerKey made an unusable key");
  return k;
};

const servers: WorkerServer[] = [];
const executors: ReplicationExecutor[] = [];
afterEach(async () => {
  await Promise.all(executors.splice(0).map((e) => e.close()));
  await Promise.all(servers.splice(0).map((s) => s.close()));
});

async function worker(k: WorkerKey, options: { cacheSize?: number; build?: string } = {}) {
  const executor = createInProcessExecutor();
  executors.push(executor);
  const server = await startWorkerServer({
    key: k,
    executor,
    build: options.build ?? "test",
    ...options,
  });
  servers.push(server);
  return server;
}

async function connect(url: string, k: WorkerKey): Promise<ConnectedWorker> {
  const hello = await helloWorker({ url, key: k });
  if (!hello.ok) throw new Error(hello.message);
  return { url, key: k, hello: hello.value };
}

/** One signed request sent as given, so tests can tamper with it. */
async function post(url: string, path: string, body: string, headers: Record<string, string>) {
  const res = await fetch(new URL(path, url), {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body,
  });
  return res.status;
}

describe("remote workers", () => {
  it("give an experiment result identical to the local executor, across two workers", async () => {
    const k = key();
    const a = await worker(k);
    const b = await worker(k);
    const remote = createRemoteExecutor([await connect(a.url, k), await connect(b.url, k)]);
    executors.push(remote);
    expect(remote.concurrency).toBe(2);
    const definition = lineDefinition({ replications: 3 });
    const [local, distributed] = await Promise.all([
      run(definition, createInProcessExecutor()),
      run(definition, remote),
    ]);
    expect(distributed.status).toBe("completed");
    expect(JSON.stringify(distributed)).toBe(JSON.stringify(local));
  });

  it("match local results on every bundled sample and reference fixture", async () => {
    const k = key();
    const server = await worker(k);
    const remote = createRemoteExecutor([await connect(server.url, k)]);
    executors.push(remote);
    const cases = [
      ...SAMPLE_NAMES.map((name) => ({ id: name, ...loadSample(name) })),
      ...REFERENCE_FIXTURES.map((f) => ({
        id: f.id,
        project: Project.parse(f.project),
        layout: f.layout === undefined ? undefined : Layout.parse(f.layout),
      })),
    ];
    for (const c of cases) {
      const definition = ExperimentDefinition.parse({
        name: c.id,
        horizon: c.project.runSettings.horizon,
        warmup: c.project.runSettings.warmup,
        replications: 2,
        objectives: [{ metric: THROUGHPUT, direction: "maximize" }],
      });
      const both = await Promise.all(
        [createInProcessExecutor(), remote].map((executor) => {
          const started = startExperiment({
            project: c.project,
            ...(c.layout ? { layout: c.layout } : {}),
            definition,
            executor,
          });
          if (!started.ok) throw new Error(`${c.id}: ${started.issues[0]?.message}`);
          return started.job.result;
        }),
      );
      expect(JSON.stringify(both[1]), c.id).toBe(JSON.stringify(both[0]));
    }
  }, 120_000);

  it("send the model again when a worker no longer holds it", async () => {
    const k = key();
    const forgetful = await worker(k, { cacheSize: 0 });
    const remote = createRemoteExecutor([await connect(forgetful.url, k)]);
    executors.push(remote);
    const definition = lineDefinition({ replications: 2, candidates: [] });
    const result = await run(definition, remote);
    expect(JSON.stringify(result)).toBe(
      JSON.stringify(await run(definition, createInProcessExecutor())),
    );
  });

  it("refuse a wrong key, a replayed or tampered request, and a stale clock", async () => {
    const k = key();
    const server = await worker(k);
    expect(await helloWorker({ url: server.url, key: key() })).toMatchObject({
      ok: false,
      message: expect.stringContaining("refused the key"),
    });
    const signed = signRequest(k, "POST", PATHS.hello, "{}");
    expect(await post(server.url, PATHS.hello, "{}", signed.headers)).toBe(200);
    expect(await post(server.url, PATHS.hello, "{}", signed.headers)).toBe(401);
    const fresh = signRequest(k, "POST", PATHS.hello, "{}");
    expect(await post(server.url, PATHS.hello, '{"x":1}', fresh.headers)).toBe(401);
    const old = signRequest(k, "POST", PATHS.hello, "{}", Date.now() - 10 * 60_000);
    expect(await post(server.url, PATHS.hello, "{}", old.headers)).toBe(401);
    expect(await post(server.url, PATHS.hello, "{}", {})).toBe(401);
    const unsigned = { ...fresh.headers, [HEADERS.signature]: "0".repeat(64) };
    expect(await post(server.url, PATHS.hello, "{}", unsigned)).toBe(401);
  });

  it("fail a replication when the worker compiles a different engine model", async () => {
    const k = key();
    const server = await worker(k);
    const planned = planExperiment(productionLine(), lineDefinition({ candidates: [] }));
    const arm = planned.ok ? planned.plan.arms[0] : undefined;
    if (!planned.ok || !arm?.plan.ok) throw new Error("plan failed");
    const remote = createRemoteExecutor([await connect(server.url, k)]);
    executors.push(remote);
    // A coordinator whose compiler differs: same document, another engine model.
    const model = { ...arm.plan.engineModel, pools: [] };
    expect(modelFingerprint(model)).not.toBe(modelFingerprint(arm.plan.engineModel));
    const record = await remote.run(
      {
        arm: arm.id,
        model,
        source: arm.plan.source,
        replication: 0,
        seed: 1,
        horizon: planned.plan.horizon,
        warmup: planned.plan.warmup,
        metrics: planned.plan.metrics,
        wipBuckets: null,
      },
      new AbortController().signal,
    );
    expect(record).toMatchObject({
      status: "failed",
      error: { message: expect.stringContaining("different engine model") },
    });
    expect(sourceKey(arm.plan.source)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("parse only keys of at least 32 bytes of hex", () => {
    expect(parseWorkerKey("abcd")).toBeNull();
    expect(parseWorkerKey("zz".repeat(32))).toBeNull();
    expect(parseWorkerKey(`${"ab".repeat(32)}\n`)).not.toBeNull();
  });
});
