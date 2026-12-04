import { RunHistory, SimSnapshot } from "@torvel/contracts";
import { z } from "zod";
import { PendingApproval } from "./approvals.ts";
import { AuditEntry } from "./audit.ts";
import { SemanticDiff } from "./diff.ts";
import { JobStatus } from "./jobs.ts";
import { ViewCaptureRequest } from "./view.ts";

/** Everything a session announces. The server forwards these on its push channel. */
export const SessionEvent = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("revision.changed"),
      revision: z.number().int(),
      command: z.string(),
      actor: z.string(),
      /** Null when the whole document was replaced (open, new). */
      diff: SemanticDiff.nullable(),
    })
    .strict(),
  z.object({ type: z.literal("audit.appended"), entry: AuditEntry }).strict(),
  z.object({ type: z.literal("approval.pending"), approval: PendingApproval }).strict(),
  z
    .object({
      type: z.literal("approval.resolved"),
      id: z.string(),
      decision: z.enum(["accepted", "rejected", "expired"]),
    })
    .strict(),
  z.object({ type: z.literal("job.progress"), job: JobStatus }).strict(),
  z.object({ type: z.literal("job.finished"), job: JobStatus }).strict(),
  z
    .object({
      type: z.literal("run.snapshot"),
      jobId: z.string(),
      snapshot: SimSnapshot,
      /** Backward seeks so far; a higher epoch may be earlier in time. */
      epoch: z.number().int().nonnegative(),
    })
    .strict(),
  /**
   * New history of a playback since the connection's last chunk, pushed by the
   * server with snapshots. Each lane starts at a segment the client may already
   * hold (possibly grown or merged since): replace that lane's segments from
   * its first `t` on.
   */
  z
    .object({
      type: z.literal("run.history"),
      jobId: z.string(),
      epoch: z.number().int().nonnegative(),
      history: RunHistory,
    })
    .strict(),
  /** An agent asked to see the view: the window renders it and answers with view.capture_reply. */
  z
    .object({
      type: z.literal("view.capture_requested"),
      requestId: z.string(),
      request: ViewCaptureRequest,
    })
    .strict(),
]);
export type SessionEvent = z.infer<typeof SessionEvent>;

export type Listener<E> = (event: E) => void;

export class Emitter<E> {
  private readonly listeners = new Set<Listener<E>>();

  on(listener: Listener<E>): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(event: E): void {
    for (const l of this.listeners) l(event);
  }
}
