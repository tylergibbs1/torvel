import { Worker } from "node:worker_threads";
import type { ReplicationRecord, ScenarioRef } from "@unbuilt/contracts";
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

interface Slot {
  readonly worker: Worker;
  /** Shared with the worker: 1 asks the running replication to stop. */
  readonly cancelFlag: Int32Array;
  /** Arm whose model the worker holds. */
  arm: ScenarioRef | null;
}

const WORKER_URL = new URL("./worker.ts", import.meta.url);

/**
 * Runs replications on a pool of worker threads, one replication per worker
 * at a time. A worker receives each arm's compiled model once and keeps it
 * frozen. Cancellation sets a shared flag the engine polls every 1000 events;
 * a worker that does not stop within `terminateAfterMs` is terminated.
 */
export function createThreadExecutor(options: ThreadExecutorOptions = {}): ReplicationExecutor {
  const size = Math.max(1, options.size ?? defaultConcurrency());
  const terminateAfterMs = options.terminateAfterMs ?? 1000;
  const maxOldGenerationSizeMb = options.maxOldGenerationSizeMb ?? 512;
  const live = new Set<Slot>();
  const idle: Slot[] = [];
  const waiting: ((slot: Slot) => void)[] = [];
  let nextTaskId = 0;

  const spawn = (): Slot => {
    const cancelFlag = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT));
    const worker = new Worker(WORKER_URL, {
      workerData: { cancelFlag: cancelFlag.buffer },
      resourceLimits: { maxOldGenerationSizeMb },
    });
    worker.unref();
    const slot: Slot = { worker, cancelFlag, arm: null };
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
  const acquire = (): Promise<Slot> => {
    const free = idle.pop() ?? (live.size < size ? spawn() : undefined);
    return free === undefined
      ? new Promise((resolve) => waiting.push(resolve))
      : Promise.resolve(free);
  };
  const release = (slot: Slot) => {
    slot.worker.unref();
    const next = waiting.shift();
    if (next === undefined) idle.push(slot);
    else next(slot);
  };
  const discard = (slot: Slot) => {
    live.delete(slot);
    void slot.worker.terminate();
    const next = waiting.shift();
    if (next !== undefined) next(spawn());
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
        const onError = (err: Error) => settle(failed(`worker crashed: ${err.message}`), false);
        const onExit = (code: number) => settle(failed(`worker exited with code ${code}`), false);
        const onAbort = () => {
          Atomics.store(slot.cancelFlag, 0, 1);
          timer = setTimeout(() => settle(cancelled, false), terminateAfterMs);
        };
        slot.worker.on("message", onMessage).on("error", onError).on("exit", onExit);
        signal.addEventListener("abort", onAbort, { once: true });
        Atomics.store(slot.cancelFlag, 0, 0);
        const { model, ...rest } = task;
        const request: RunRequest = {
          taskId,
          task: rest,
          model: slot.arm === task.arm ? null : model,
        };
        slot.arm = task.arm;
        slot.worker.ref();
        slot.worker.postMessage(request);
      });
    },
    async close() {
      const slots = [...live];
      live.clear();
      idle.length = 0;
      await Promise.all(slots.map((s) => s.worker.terminate()));
    },
  };
}
