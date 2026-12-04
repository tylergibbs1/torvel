import type { ReplicationRecord } from "@torvel/contracts";
import type { EngineModel } from "@torvel/engine";
import type { ReplicationExecutor, ReplicationTask } from "../executor.ts";
import type { ArmSource } from "../plan.ts";
import { replyIsAuthentic, signRequest, type WorkerKey } from "./auth.ts";
import {
  Hello,
  modelFingerprint,
  PATHS,
  RunReply,
  type RunRequest,
  sourceKey,
} from "./protocol.ts";

/** A worker as the coordinator knows it: where it is and the key both hold. */
export interface WorkerAddress {
  /** http(s) origin, e.g. `http://127.0.0.1:7341` (an SSH tunnel's local end). */
  readonly url: string;
  readonly key: WorkerKey;
}

export interface ConnectedWorker extends WorkerAddress {
  readonly hello: Hello;
}

export type CallResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly message: string };

/** One signed POST; the reply counts only when the worker signed it for this request. */
async function call(
  worker: WorkerAddress,
  path: string,
  payload: unknown,
  signal?: AbortSignal,
): Promise<CallResult<unknown>> {
  const body = JSON.stringify(payload);
  const signed = signRequest(worker.key, "POST", path, body);
  let res: Response;
  try {
    res = await fetch(new URL(path, worker.url), {
      method: "POST",
      headers: { "content-type": "application/json", ...signed.headers },
      body,
      ...(signal ? { signal } : {}),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, message: `worker ${worker.url} unreachable: ${message}` };
  }
  const text = await res.text();
  if (res.status === 401) {
    return { ok: false, message: `worker ${worker.url} refused the key (or the clocks differ)` };
  }
  const signature = res.headers.get("x-torvel-signature");
  if (!replyIsAuthentic(worker.key, signed.nonce, res.status, text, signature)) {
    return { ok: false, message: `worker ${worker.url} sent a reply not signed with the key` };
  }
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, message: `worker ${worker.url} sent malformed JSON` };
  }
}

/** Says hello: the worker's build and capacity, from a reply signed with the key. */
export async function helloWorker(worker: WorkerAddress): Promise<CallResult<Hello>> {
  const r = await call(worker, PATHS.hello, {}, AbortSignal.timeout(10_000));
  if (!r.ok) return r;
  const hello = Hello.safeParse(r.value);
  return hello.success
    ? { ok: true, value: hello.data }
    : { ok: false, message: `worker ${worker.url} speaks another protocol version` };
}

interface Slot {
  readonly worker: ConnectedWorker;
  /** Arms this worker has been sent, by source key. */
  readonly sent: Set<string>;
}

/**
 * Runs replications on remote workers, one slot per replication a worker runs at once. Each
 * worker gets an arm's model document once and compiles it; results come back as the same
 * records a local executor makes, so an experiment's result is the same wherever it ran.
 */
export function createRemoteExecutor(workers: readonly ConnectedWorker[]): ReplicationExecutor {
  const keys = new WeakMap<ArmSource, string>();
  const fingerprints = new WeakMap<EngineModel, string>();
  const idle: Slot[] = workers.flatMap((worker) => {
    const sent = new Set<string>();
    return Array.from({ length: worker.hello.concurrency }, () => ({ worker, sent }));
  });
  const waiting: ((slot: Slot | null) => void)[] = [];
  let closed = false;
  const concurrency = idle.length;

  const acquire = (): Promise<Slot | null> => {
    if (closed) return Promise.resolve(null);
    const free = idle.shift();
    return free ? Promise.resolve(free) : new Promise((resolve) => waiting.push(resolve));
  };
  const release = (slot: Slot) => {
    const next = waiting.shift();
    if (next) next(slot);
    else idle.push(slot);
  };
  const keyOf = (source: ArmSource) => {
    let key = keys.get(source);
    if (key === undefined) {
      key = sourceKey(source);
      keys.set(source, key);
    }
    return key;
  };
  const fingerprintOf = (model: EngineModel) => {
    let fp = fingerprints.get(model);
    if (fp === undefined) {
      fp = modelFingerprint(model);
      fingerprints.set(model, fp);
    }
    return fp;
  };

  return {
    concurrency,
    async run(task: ReplicationTask, signal: AbortSignal): Promise<ReplicationRecord> {
      const { replication, seed } = task;
      const cancelled: ReplicationRecord = { status: "cancelled", replication, seed };
      const failed = (message: string): ReplicationRecord => ({
        status: "failed",
        replication,
        seed,
        error: { code: "internal", message },
      });
      const slot = await acquire();
      if (slot === null) return cancelled;
      try {
        if (signal.aborted) return cancelled;
        const key = keyOf(task.source);
        const request = (withSource: boolean): RunRequest => ({
          sourceKey: key,
          source: withSource ? task.source : null,
          fingerprint: fingerprintOf(task.model),
          task: {
            arm: task.arm,
            replication,
            seed,
            horizon: task.horizon,
            warmup: task.warmup,
            metrics: task.metrics.map((m) => ({ key: m.key, ref: m.ref })),
            wipBuckets: task.wipBuckets,
          },
        });
        for (const withSource of slot.sent.has(key) ? [false, true] : [true]) {
          const r = await call(slot.worker, PATHS.run, request(withSource), signal);
          if (signal.aborted) return cancelled;
          if (!r.ok) return failed(r.message);
          const reply = RunReply.safeParse(r.value);
          if (!reply.success) return failed(`worker ${slot.worker.url} sent an unexpected reply`);
          slot.sent.add(key);
          if (reply.data.kind === "record") return reply.data.record;
          slot.sent.delete(key);
        }
        return failed(`worker ${slot.worker.url} asked for the model twice`);
      } finally {
        release(slot);
      }
    },
    async close() {
      closed = true;
      for (const next of waiting.splice(0)) next(null);
    },
  };
}
