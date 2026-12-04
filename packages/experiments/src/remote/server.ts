import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { canonicalJson, type ReplicationRecord } from "@torvel/contracts";
import type { EngineModel } from "@torvel/engine";
import type { ReplicationExecutor } from "../executor.ts";
import { type ArmSource, planArm } from "../plan.ts";
import { NonceLedger, signReply, verifyRequest, type WorkerKey } from "./auth.ts";
import {
  type Hello,
  MAX_REQUEST_BYTES,
  modelFingerprint,
  PATHS,
  PROTOCOL_VERSION,
  type RunReply,
  RunRequest,
  sha256,
} from "./protocol.ts";

export interface WorkerServerOptions {
  readonly key: WorkerKey;
  /** Runs the replications here (a thread pool on a real worker). */
  readonly executor: ReplicationExecutor;
  /** This build's id, reported in the hello so a coordinator can refuse a mismatch. */
  readonly build: string;
  /** Default 127.0.0.1: reach it through a tunnel unless you mean to expose it. */
  readonly host?: string;
  /** Default 0: any free port. */
  readonly port?: number;
  /** Compiled arms kept. Default 64. */
  readonly cacheSize?: number;
}

export interface WorkerServer {
  readonly url: string;
  close(): Promise<void>;
}

interface Compiled {
  readonly model: EngineModel;
  readonly source: ArmSource;
  readonly fingerprint: string;
}

type Compile =
  | { readonly ok: true; readonly arm: Compiled }
  | { readonly ok: false; message: string };

class BodyTooLarge extends Error {}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_REQUEST_BYTES) {
        reject(new BodyTooLarge());
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

/**
 * Serves replications to coordinators that hold the same key. It accepts only the protocol's JSON
 * (the model document and a task), compiles the model itself and never evaluates anything sent.
 */
export async function startWorkerServer(options: WorkerServerOptions): Promise<WorkerServer> {
  const { key, executor } = options;
  const ledger = new NonceLedger();
  const cache = new Map<string, Compiled>();
  const cacheSize = options.cacheSize ?? 64;
  const hello: Hello = {
    protocol: PROTOCOL_VERSION,
    build: options.build,
    concurrency: executor.concurrency,
  };

  const compile = (id: string, source: ArmSource): Compile => {
    const plan = planArm(source.project, source.settings, source.layout ?? undefined, source.arm);
    if (!plan.ok) {
      return { ok: false, message: plan.issues[0]?.message ?? "the model does not compile" };
    }
    const compiled: Compiled = {
      model: plan.engineModel,
      source: plan.source,
      fingerprint: modelFingerprint(plan.engineModel),
    };
    cache.set(id, compiled);
    if (cache.size > cacheSize) cache.delete(cache.keys().next().value as string);
    return { ok: true, arm: compiled };
  };

  const run = async (body: unknown, signal: AbortSignal): Promise<RunReply | null> => {
    const parsed = RunRequest.safeParse(body);
    if (!parsed.success) return null;
    const { sourceKey, source, fingerprint, task } = parsed.data;
    const rawSource = (body as { source: unknown }).source;
    if (source !== null && sha256(canonicalJson(rawSource)) !== sourceKey) return null;
    const failed = (message: string): RunReply => ({
      kind: "record",
      record: {
        status: "failed",
        replication: task.replication,
        seed: task.seed,
        error: { code: "validation_failed", message },
      },
    });
    let arm = cache.get(sourceKey);
    if (arm === undefined) {
      if (source === null) return { kind: "need_source" };
      const compiled = compile(sourceKey, source);
      if (!compiled.ok) return failed(compiled.message);
      arm = compiled.arm;
    }
    if (arm.fingerprint !== fingerprint) {
      return failed(
        `This worker (build ${options.build}) compiled a different engine model than the coordinator; run the same Torvel build on both.`,
      );
    }
    const record: ReplicationRecord = await executor.run(
      { ...task, model: arm.model, source: arm.source },
      signal,
    );
    return { kind: "record", record };
  };

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const refuse = (status: number) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: status === 401 ? "unauthorized" : "bad request" }));
    };
    const path = req.url ?? "";
    if (req.method !== "POST" || (path !== PATHS.hello && path !== PATHS.run)) return refuse(404);
    let body: string;
    try {
      body = await readBody(req);
    } catch (err) {
      return refuse(err instanceof BodyTooLarge ? 413 : 400);
    }
    const nonce = verifyRequest(key, ledger, {
      method: "POST",
      path,
      body,
      header: (name) => {
        const v = req.headers[name];
        return typeof v === "string" ? v : undefined;
      },
    });
    if (nonce === null) return refuse(401);
    const controller = new AbortController();
    res.on("close", () => {
      if (!res.writableFinished) controller.abort();
    });
    let reply: unknown;
    if (path === PATHS.hello) reply = hello;
    else {
      let json: unknown;
      try {
        json = JSON.parse(body);
      } catch {
        return refuse(400);
      }
      reply = await run(json, controller.signal);
      if (reply === null) return refuse(400);
    }
    const text = JSON.stringify(reply);
    res.writeHead(200, {
      "content-type": "application/json",
      "x-torvel-signature": signReply(key, nonce, 200, text),
    });
    res.end(text);
  };

  const server = createServer((req, res) => {
    handle(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });
  server.requestTimeout = 0;
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 0, options.host ?? "127.0.0.1", () => resolve());
  });
  const address = server.address() as AddressInfo;
  const host = address.family === "IPv6" ? `[${address.address}]` : address.address;
  return {
    url: `http://${host}:${address.port}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
