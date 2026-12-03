/** Where crash-recovery copies live; pass one in `SessionOptions.recovery`. */
export { RecoveryStore } from "@unbuilt/persistence";
export {
  type Actor,
  type ActorKind,
  ActorLabel,
  actorLabel,
  mcpActor,
  parseActor,
} from "./actor.ts";
export { type PendingApproval, PendingApproval as PendingApprovalSchema } from "./approvals.ts";
export { type AuditEntry, AuditEntry as AuditEntrySchema } from "./audit.ts";
export {
  type CatalogEntry,
  CatalogEntry as CatalogEntrySchema,
  catalogEntry,
  commandSchemas,
} from "./catalog.ts";
export type { Command, CommandContext, CommandUi, Enabled, ToolbarPlacement } from "./command.ts";
export {
  type AgentActor,
  type AgentCredential,
  type AgentTokenInfo,
  AgentTokens,
} from "./credentials.ts";
export { type DiffEntry, diffProjects, type SemanticDiff, summarizeDiff } from "./diff.ts";
export { type SessionEvent, SessionEvent as SessionEventSchema } from "./events.ts";
export { type JobStatus, JobStatus as JobStatusSchema } from "./jobs.ts";
export { applyEdits, type EditOp, EditOp as EditOpSchema } from "./ops.ts";
export { COMMANDS, createRegistry } from "./registry.ts";
export {
  type ExperimentManifest,
  type RunRecord,
  type RunSummary,
  RunSummary as RunSummarySchema,
} from "./results.ts";
export {
  FULL_ACCESS,
  type PermissionPolicy,
  parseScopeList,
  policy,
  policyToWire,
  READ_ONLY,
  SCOPES,
  type Scope,
} from "./scope.ts";
export {
  type CommandResult,
  type OpenDocument,
  type Registry,
  Session,
  type SessionOptions,
} from "./session.ts";

import { createRegistry } from "./registry.ts";
import { Session, type SessionOptions } from "./session.ts";

/** A session over the full command registry. */
export function createSession(options: Omit<SessionOptions, "registry"> = {}): Session {
  return new Session({ ...options, registry: createRegistry() });
}
