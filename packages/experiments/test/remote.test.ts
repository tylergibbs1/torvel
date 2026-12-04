import { networkInterfaces } from "node:os";
import { createServer as createTlsServer, connect as tlsConnect } from "node:tls";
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
import { route } from "../src/remote/channel.ts";
import {
  type ConnectedWorker,
  connectWorker,
  createRemoteExecutor,
  newTlsIdentity,
  newWorkerKey,
  parseCertPin,
  parseTlsIdentity,
  parseWorkerEndpoint,
  parseWorkerKey,
  type ServerChannel,
  startWorkerServer,
  type TlsIdentity,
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

const identity = (): TlsIdentity => {
  const id = parseTlsIdentity(newTlsIdentity());
  if (id === null) throw new Error("newTlsIdentity made an unusable identity");
  return id;
};
const IDENTITY = identity();

async function worker(k: WorkerKey, options: { cacheSize?: number; channel?: ServerChannel } = {}) {
  const executor = createInProcessExecutor();
  executors.push(executor);
  const server = await startWorkerServer({
    key: k,
    executor,
    build: "test",
    channel: options.channel ?? { kind: "tls", identity: IDENTITY },
    ...(options.cacheSize === undefined ? {} : { cacheSize: options.cacheSize }),
  });
  servers.push(server);
  return server;
}

const endpointOf = (server: WorkerServer, fingerprint = server.fingerprint ?? undefined) => {
  const endpoint = parseWorkerEndpoint(server.url, fingerprint);
  if (!endpoint.ok) throw new Error(endpoint.message);
  return endpoint.value;
};

async function connect(server: WorkerServer, k: WorkerKey): Promise<ConnectedWorker> {
  const connected = await connectWorker({ endpoint: endpointOf(server), key: k });
  if (!connected.ok) throw new Error(connected.message);
  return connected.value;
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
    const remote = createRemoteExecutor([await connect(a, k), await connect(b, k)]);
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
    const remote = createRemoteExecutor([await connect(server, k)]);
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
    const remote = createRemoteExecutor([await connect(forgetful, k)]);
    executors.push(remote);
    const definition = lineDefinition({ replications: 2, candidates: [] });
    const result = await run(definition, remote);
    expect(JSON.stringify(result)).toBe(
      JSON.stringify(await run(definition, createInProcessExecutor())),
    );
  });

  it("refuse a wrong key, a replayed or tampered request, and a stale clock", async () => {
    const k = key();
    // Plaintext on loopback, so the test can send requests by hand.
    const server = await worker(k, { channel: { kind: "insecure-local" } });
    expect(server.url).toMatch(/^http:\/\/127\.0\.0\.1:/);
    expect(await connectWorker({ endpoint: endpointOf(server), key: key() })).toMatchObject({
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
    const remote = createRemoteExecutor([await connect(server, k)]);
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

  it("send nothing to a worker whose certificate is not the pinned one", async () => {
    const k = key();
    const server = await worker(k);
    const other = identity();
    expect(await connectWorker({ endpoint: endpointOf(server, other.pin), key: k })).toMatchObject({
      ok: false,
      message: expect.stringContaining("fingerprint"),
    });
    // An impostor holding another certificate: the pin check happens before any byte is sent.
    const received: Buffer[] = [];
    const impostor = createTlsServer({ key: other.key, cert: other.cert }, (socket) =>
      socket.on("data", (d: Buffer) => received.push(d)),
    );
    await new Promise<void>((resolve) => impostor.listen(0, "127.0.0.1", resolve));
    const port = (impostor.address() as { port: number }).port;
    const pinned = parseWorkerEndpoint(`https://127.0.0.1:${port}`, IDENTITY.pin);
    if (!pinned.ok) throw new Error(pinned.message);
    expect(await route(pinned.value, AbortSignal.timeout(5000))).toMatchObject({ ok: false });
    expect(await connectWorker({ endpoint: pinned.value, key: k })).toMatchObject({ ok: false });
    // Closing waits for both connections to end, so anything they sent has arrived.
    await new Promise((resolve) => impostor.close(resolve));
    expect(Buffer.concat(received).length).toBe(0);
  });

  it("speak only TLS on a TLS worker: a plaintext request gets no answer", async () => {
    const server = await worker(key());
    expect(server.url).toMatch(/^https:/);
    const plain = server.url.replace(/^https:/, "http:");
    const status = await post(plain, PATHS.hello, "{}", {}).catch(() => "refused");
    expect(status).toBe("refused");
  });

  it("refuse plaintext from a non-loopback address", async () => {
    // The coordinator will not send plaintext off this machine.
    for (const url of [
      "http://10.0.0.12:7341",
      "http://192.168.1.5",
      "http://127.0.0.1.example.com",
    ]) {
      expect(parseWorkerEndpoint(url)).toMatchObject({
        ok: false,
        message: expect.stringContaining("Refusing plaintext"),
      });
    }
    expect(parseWorkerEndpoint("http://127.0.0.1:7341")).toMatchObject({ ok: true });
    expect(parseWorkerEndpoint("http://[::1]:7341")).toMatchObject({ ok: true });
    expect(parseWorkerEndpoint("https://10.0.0.12:7341")).toMatchObject({
      ok: false,
      message: expect.stringContaining("fingerprint"),
    });
    // The plaintext worker listens on loopback only: from this machine's own external address,
    // the connection is refused before anything is read.
    const server = await worker(key(), { channel: { kind: "insecure-local" } });
    const port = Number(new URL(server.url).port);
    const external = Object.values(networkInterfaces())
      .flat()
      .find((i) => i !== undefined && !i.internal && i.family === "IPv4")?.address;
    if (external !== undefined) {
      const outcome = await new Promise<string>((resolve) => {
        const socket = tlsConnect({ host: external, port, rejectUnauthorized: false });
        socket.once("error", (e: NodeJS.ErrnoException) => resolve(e.code ?? "error"));
        socket.once("secureConnect", () => resolve("connected"));
      });
      expect(outcome).toBe("ECONNREFUSED");
    }
  });

  it("parse identities and pins", () => {
    const other = identity();
    expect(parseTlsIdentity(`${IDENTITY.key}${other.cert}`)).toBeNull();
    expect(parseTlsIdentity("not pem")).toBeNull();
    const colons = IDENTITY.pin.slice(7).toUpperCase().match(/../g)?.join(":") ?? "";
    expect(parseCertPin(colons)).toBe(IDENTITY.pin);
    expect(parseCertPin("sha256:abc")).toBeNull();
  });

  it("parse only keys of at least 32 bytes of hex", () => {
    expect(parseWorkerKey("abcd")).toBeNull();
    expect(parseWorkerKey("zz".repeat(32))).toBeNull();
    expect(parseWorkerKey(`${"ab".repeat(32)}\n`)).not.toBeNull();
  });
});
