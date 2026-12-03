import { parentPort, workerData } from "node:worker_threads";
import type { EngineModel } from "@unbuilt/engine";
import { executeTask } from "../executor.ts";
import { deepFreeze } from "../freeze.ts";
import { type RunRequest, WorkerInit, type WorkerReply } from "./protocol.ts";

const port = parentPort;
if (port === null) throw new Error("worker.ts must run as a worker thread");
const cancelFlag = new Int32Array(WorkerInit.parse(workerData).cancelFlag);
let held: { readonly arm: string; readonly model: EngineModel } | null = null;

port.on("message", (req: RunRequest) => {
  if (req.model !== null) held = { arm: req.task.arm, model: deepFreeze(req.model) };
  const { replication, seed } = req.task;
  const record: WorkerReply["record"] =
    held?.arm === req.task.arm
      ? executeTask({ ...req.task, model: held.model }, () => Atomics.load(cancelFlag, 0) !== 0)
      : {
          status: "failed",
          replication,
          seed,
          error: { code: "internal", message: `worker has no model for arm "${req.task.arm}"` },
        };
  port.postMessage({ taskId: req.taskId, record } satisfies WorkerReply);
});
