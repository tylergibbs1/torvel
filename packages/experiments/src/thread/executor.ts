import { Worker } from "node:worker_threads";
import type { ReplicationRecord } from "@torvel/contracts";
import type { EngineModel } from "@torvel/engine";
import { defaultConcurrency, type ReplicationExecutor, type ReplicationTask } from "../executor.ts";
import { type RunRequest, WorkerReply } from "./protocol.ts";

export interface ThreadExecutorOptions {
  /** Worker count. Default: min(cores - 1, 8), at least 1. */
  readonly size?: number;
  /** Old-generation heap cap per worker; a worker that exceeds it fails its replication. Default 512. */
  readonly maxOldGenerationSizeMb?: number;
  /** After cancellation, a worker still running this long is terminated and replaced. Default 1000. */
  readonly terminateAfterMs?: number;
}

/**
 * Each worker's young generation. A replication makes many short-lived objects; V8's default
 * young generation promotes them to the old generation in batches that can cross the old cap,
 * and Node terminates a worker at the first such sign, before a full collection would free them.
 */
const YOUNG_GENERATION_MB = 16;

interface Slot {
  readonly worker: Worker;
  /** Shared with the worker: 1 asks the running replication to stop. */
  readonly cancelFlag: Int32Array;
  /**
   * The model the worker holds, by identity. Arm ids repeat across experiments (every one has a
   * "baseline") while the model behind them changes with each edit, so an id cannot key the cache.
   */
  held: EngineModel | null;
}

/**
 * Set by the single-file CLI build (esbuild `define`) to the bundled worker's source: a
 * single-file binary has no worker.ts beside it, so the worker then runs from that string.
 */
declare const __TORVEL_WORKER_SOURCE__: string | undefined;

const WORKER: { readonly script: string | URL; readonly eval: boolean } =
  typeof __TORVEL_WORKER_SOURCE__ === "string"
    ? { script: __TORVEL_WORKER_SOURCE__, eval: true }
    : { script: new URL("./worker.ts", import.meta.url), eval: false };

/**
 * Runs replications on a pool of worker threads, one replication per worker
 * at a time. A worker receives each compiled model once and keeps it frozen
 * until a task brings another. Cancellation sets a shared flag the engine polls every 1000 events;
 * a worker that does not stop within `terminateAfterMs` is terminated.
 */
export function createThreadExecutor(options: ThreadExecutorOptions = {}): ReplicationExecutor {
  const size = Math.max(1, options.size ?? defaultConcurrency());
  const terminateAfterMs = options.terminateAfterMs ?? 1000;
  const maxOldGenerationSizeMb = options.maxOldGenerationSizeMb ?? 512;
  const live = new Set<Slot>();
  const idle: Slot[] = [];
  /** A waiter gets a worker, or null once the pool closed. */
  const waiting: ((slot: Slot | null) => void)[] = [];
  /** Closed is final: no worker starts after it, and every run still open settles as cancelled. */
  let pool: "open" | "closed" = "open";
  let nextTaskId = 0;

  const spawn = (): Slot => {
    const cancelFlag = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT));
    const worker = new Worker(WORKER.script, {
      eval: WORKER.eval,
      workerData: { cancelFlag: cancelFlag.buffer },
      resourceLimits: { maxOldGenerationSizeMb, maxYoungGenerationSizeMb: YOUNG_GENERATION_MB },
    });
    worker.unref();
    const slot: Slot = { worker, cancelFlag, held: null };
    // A busy worker's crash is reported by run(); these keep an idle crash from
    // becoming an uncaught error and drop the dead worker from the pool.
    worker.on("error", () => {});
    worker.on("exit", () => {
      live.delete(slot);
      const i = idle.indexOf(slot);
      if (i >= 0) idle.splice(i, 1);
    });
    live.add(slot);
    return slot;
  };
  const acquire = (): Promise<Slot | null> => {
    if (pool === "closed") return Promise.resolve(null);
    const free = idle.pop() ?? (live.size < size ? spawn() : undefined);
    return free === undefined
      ? new Promise((resolve) => waiting.push(resolve))
      : Promise.resolve(free);
  };
  const release = (slot: Slot) => {
    if (pool === "closed") {
      void slot.worker.terminate();
      return;
    }
    slot.worker.unref();
    const next = waiting.shift();
    if (next === undefined) idle.push(slot);
    else next(slot);
  };
  const discard = (slot: Slot) => {
    live.delete(slot);
    void slot.worker.terminate();
    const next = waiting.shift();
    if (next !== undefined) next(pool === "open" ? spawn() : null);
  };

  return {
    concurrency: size,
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
      if (signal.aborted) {
        release(slot);
        return cancelled;
      }
      return new Promise((resolve) => {
        let settled = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const taskId = nextTaskId++;
        const settle = (record: ReplicationRecord, healthy: boolean) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          signal.removeEventListener("abort", onAbort);
          slot.worker.off("message", onMessage).off("error", onError).off("exit", onExit);
          if (healthy) release(slot);
          else discard(slot);
          resolve(record);
        };
        const onMessage = (msg: unknown) => {
          const reply = WorkerReply.safeParse(msg);
          if (reply.success && reply.data.taskId === taskId) settle(reply.data.record, true);
          else settle(failed("worker sent an unexpected reply"), false);
        };
        // A worker the pool terminated on close did not fail: its replication was cancelled.
        const gone = (message: string) =>
          settle(pool === "closed" ? cancelled : failed(message), false);
        const onError = (err: Error) => gone(`worker crashed: ${err.message}`);
        const onExit = (code: number) => gone(`worker exited with code ${code}`);
        const onAbort = () => {
          Atomics.store(slot.cancelFlag, 0, 1);
          timer = setTimeout(() => settle(cancelled, false), terminateAfterMs);
        };
        slot.worker.on("message", onMessage).on("error", onError).on("exit", onExit);
        signal.addEventListener("abort", onAbort, { once: true });
        Atomics.store(slot.cancelFlag, 0, 0);
        // The source stays here: a worker thread runs the compiled model it already holds.
        const { model, source: _source, ...rest } = task;
        const request: RunRequest = {
          taskId,
          task: rest,
          model: slot.held === model ? null : model,
        };
        slot.held = model;
        slot.worker.ref();
        slot.worker.postMessage(request);
      });
    },
    async close() {
      pool = "closed";
      for (const next of waiting.splice(0)) next(null);
      const slots = [...live];
      live.clear();
      idle.length = 0;
      await Promise.all(slots.map((s) => s.worker.terminate()));
    },
  };
}
