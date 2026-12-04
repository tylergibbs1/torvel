import { ReplicationRecord } from "@torvel/contracts";
import type { EngineModel } from "@torvel/engine";
import { z } from "zod";
import type { ReplicationTask } from "../executor.ts";

/** Main thread to worker. `model` is null when the worker already holds the task's model. */
export interface RunRequest {
  readonly taskId: number;
  readonly task: Omit<ReplicationTask, "model" | "source">;
  readonly model: EngineModel | null;
}

/** Worker to main thread; parsed on arrival because it crosses a thread boundary. */
export const WorkerReply = z
  .object({ taskId: z.number().int(), record: ReplicationRecord })
  .strict();
export type WorkerReply = z.infer<typeof WorkerReply>;

export const WorkerInit = z.object({ cancelFlag: z.instanceof(SharedArrayBuffer) }).strict();
export type WorkerInit = z.infer<typeof WorkerInit>;
