/** Where crash-recovery copies live; pass one in `SessionOptions.recovery`. */
export { RecentProjects, RecoveryStore } from "@torvel/persistence";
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
export { buildCommit, commitDefine, VERSION } from "./build-info.ts";
export {
  type CatalogEntry,
  CatalogEntry as CatalogEntrySchema,
  type CatalogSummary,
  catalogEntry,
  catalogSummary,
  commandSchemas,
} from "./catalog.ts";
export {
  Alert,
  ArmExpectation,
  ExpectationCheck,
  ExpectationReport,
  NewIssue,
  RunExpectation,
} from "./checks.ts";
export type {
  Annotations,
  Command,
  CommandContext,
  CommandUi,
  Effects,
  Enabled,
  JobSpec,
  ToolbarPlacement,
} from "./command.ts";
export { DesignSpec } from "./commands/design.ts";
export {
  type ConciseExperiment,
  type ConciseRun,
  conciseExperiment,
  conciseRun,
} from "./concise.ts";
export {
  type AgentActor,
  type AgentCredential,
  type AgentTokenInfo,
  AgentTokens,
} from "./credentials.ts";
export {
  type DiffEntry,
  type DiffModel,
  describeDiff,
  diffProjects,
  SemanticDiff,
  summarizeDiff,
} from "./diff.ts";
export { DoctorReport } from "./doctor/index.ts";
export { INSTALL, type Install, installCommand } from "./doctor/install.ts";
export { type AgentError, agentError, type Recovery, type Retry, recoveryFor } from "./errors.ts";
export { type SessionEvent, SessionEvent as SessionEventSchema } from "./events.ts";
export { isTerminal, type JobStatus, JobStatus as JobStatusSchema } from "./jobs.ts";
export {
  type ClientEnv,
  type ConfiguredEntry,
  configPath,
  configuredEntry,
  MCP_CLIENTS,
  type McpClient,
  SERVER_NAME,
  type ServerEntry,
} from "./mcp-clients.ts";
export { applyEdits, type EditOp, EditOp as EditOpSchema } from "./ops.ts";
export { checkRoot, type FileRoots, resolveUserPath } from "./paths.ts";
export {
  mintPresenceProof,
  newPresenceKey,
  PRESENCE_COMMANDS,
  PresenceCommand,
  PresenceGate,
  type PresenceLevel,
  type PresenceMethod,
  parsePresenceKey,
} from "./presence.ts";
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
  type DispatchOptions,
  type DocumentAccess,
  type OpenDocument,
  type Registry,
  Session,
  type SessionOptions,
} from "./session.ts";
export { closest, unknownCommandMessage } from "./suggest.ts";
export {
  VIEW_IMAGE_MAX_BYTES,
  type ViewCaptureRequest,
  type ViewCaptureResult,
  ViewCaptures,
  ViewImage,
} from "./view.ts";

import { createRegistry } from "./registry.ts";
import { Session, type SessionOptions } from "./session.ts";

/** A session over the full command registry. */
export function createSession(options: Omit<SessionOptions, "registry"> = {}): Session {
  return new Session({ ...options, registry: createRegistry() });
}
export { endProcess } from "./exit.ts";
