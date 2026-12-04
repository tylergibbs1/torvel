import { parentPort, workerData } from "node:worker_threads";
import type { EngineModel } from "@torvel/engine";
import { executeTask } from "../executor.ts";
import { deepFreeze } from "../freeze.ts";
import { type RunRequest, WorkerInit, type WorkerReply } from "./protocol.ts";

const port = parentPort;
if (port === null) throw new Error("worker.ts must run as a worker thread");
const cancelFlag = new Int32Array(WorkerInit.parse(workerData).cancelFlag);
/** The last model sent; a request without one runs on it (the executor tracks what each worker holds). */
let held: EngineModel | null = null;

port.on("message", (req: RunRequest) => {
  if (req.model !== null) held = deepFreeze(req.model);
  const { replication, seed } = req.task;
  const record: WorkerReply["record"] =
    held !== null
      ? executeTask({ ...req.task, model: held }, () => Atomics.load(cancelFlag, 0) !== 0)
      : {
          status: "failed",
          replication,
          seed,
          error: { code: "internal", message: "worker was sent a task before any model" },
        };
  port.postMessage({ taskId: req.taskId, record } satisfies WorkerReply);
});
