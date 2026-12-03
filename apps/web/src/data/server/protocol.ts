import {
  AgentTokenInfo,
  AuditEntry,
  type EditOp,
  JobStatus,
  PendingApproval,
  SemanticDiff,
} from "@unbuilt/commands/wire";
import {
  type ExperimentDefinitionInput,
  ExperimentResult,
  Layout,
  type MetricRef,
  Project,
  SimSnapshot,
  ValidationIssue,
} from "@unbuilt/contracts";
import { z } from "zod";

/**
 * The slice of the command catalog the workspace calls, with each command's
 * input type and the zod schema its output is parsed with on arrival.
 */

const Revision = z.number().int();

const ValidationSummary = z
  .object({
    ok: z.boolean(),
    errors: z.number().int().nonnegative(),
    warnings: z.number().int().nonnegative(),
    issues: z.array(ValidationIssue),
  })
  .strict();
export type ValidationSummary = z.infer<typeof ValidationSummary>;

const Opened = z.object({ revision: Revision, name: z.string() }).loose();
const Playback = z.object({ job: JobStatus, snapshot: SimSnapshot }).strict();

export const ProjectInfo = z.discriminatedUnion("open", [
  z.object({ open: z.literal(false), revision: Revision }).strict(),
  z
    .object({
      open: z.literal(true),
      revision: Revision,
      name: z.string(),
      dir: z.string().nullable(),
      dirty: z.boolean(),
      modelHash: z.string(),
    })
    .loose(),
]);

const ResultsGet = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("run"), runId: z.string() }).loose(),
  z
    .object({
      kind: z.literal("experiment"),
      experimentId: z.string(),
      revision: z.number().int().nullable(),
      result: ExperimentResult,
    })
    .strict(),
]);

const Estimate = z.looseObject({ kind: z.enum(["empty", "insufficient", "interval"]) });
const ResultsCompare = z
  .object({
    baseRunId: z.string(),
    candidateRunId: z.string(),
    paired: z.boolean(),
    metrics: z.array(
      z
        .object({
          metric: z.string(),
          base: Estimate,
          candidate: Estimate,
          difference: z.looseObject({ pairs: z.number() }).nullable(),
        })
        .strict(),
    ),
    notes: z.array(z.string()),
  })
  .strict();

export const OUTPUTS = {
  "project.info": ProjectInfo,
  "project.get": z.object({ revision: Revision, project: Project, layout: Layout }).strict(),
  "project.save": z.object({ dir: z.string(), revision: Revision, savedBy: z.string() }).strict(),
  "sample.open": Opened,
  "model.apply": z
    .object({ revision: Revision, diff: SemanticDiff, validation: ValidationSummary })
    .strict(),
  "model.diff": z
    .object({ baseRevision: Revision, diff: SemanticDiff, validation: ValidationSummary })
    .strict(),
  "model.validate": ValidationSummary.extend({ revision: Revision }),
  "simulation.start": z
    .object({ jobId: z.string(), status: JobStatus.shape.status, runId: z.string().nullable() })
    .strict(),
  "simulation.step": Playback,
  "simulation.advance": Playback,
  "simulation.cancel": JobStatus,
  "simulation.status": JobStatus,
  "experiment.run": z
    .object({
      jobId: z.string(),
      experimentId: z.string(),
      status: JobStatus.shape.status,
      total: z.number().int(),
      revision: Revision,
    })
    .strict(),
  "experiment.status": z
    .object({ job: JobStatus, experimentId: z.string(), result: ExperimentResult.nullable() })
    .strict(),
  "experiment.cancel": JobStatus,
  "results.get": ResultsGet,
  "results.compare": ResultsCompare,
  "audit.list": z.object({ entries: z.array(AuditEntry) }).strict(),
  "approval.list": z.object({ approvals: z.array(PendingApproval) }).strict(),
  "approval.accept": z.object({ approval: PendingApproval }).strict(),
  "approval.reject": z.object({ approval: PendingApproval }).strict(),
  "history.revert": z.object({ revision: Revision, diff: SemanticDiff }).strict(),
  "agent.create_token": z.object({ token: z.string(), agent: AgentTokenInfo }).strict(),
  "agent.list_tokens": z.object({ agents: z.array(AgentTokenInfo) }).strict(),
  "agent.revoke_token": z.object({ revoked: z.string() }).strict(),
} as const;

type Empty = Record<string, never>;
/** What the server parses: plain strings where the parsed op has branded ids. */
export type EditOpInput = z.input<typeof EditOp>;
type JobRef = { jobId: string };

export interface CommandInputs {
  "project.info": Empty;
  "project.get": Empty;
  "project.save": { path?: string };
  "sample.open": { name: "production-line" | "warehouse"; discardUnsaved?: boolean };
  "model.apply": { ops: readonly EditOpInput[]; expectedRevision: number };
  "model.diff": { ops: readonly EditOpInput[] };
  "model.validate": Empty;
  "simulation.start": {
    scenario?: string;
    mode: "batch" | "interactive";
    replications?: number;
    seed?: number;
    horizon?: { value: number; unit: "ms" | "s" | "min" | "h" };
    warmup?: { value: number; unit: "ms" | "s" | "min" | "h" };
    wait?: boolean;
  };
  "simulation.step": JobRef & { count?: number };
  "simulation.advance": JobRef & ({ byMs: number } | { toMs: number });
  "simulation.cancel": JobRef;
  "simulation.status": JobRef;
  "experiment.run": { definition: ExperimentDefinitionInput; wait?: boolean };
  "experiment.status": JobRef;
  "experiment.cancel": JobRef;
  "results.get": { experimentId: string } | { runId: string; includeReplications?: boolean };
  "results.compare": { baseRunId: string; candidateRunId: string; metrics?: MetricRef[] };
  "audit.list": { limit?: number };
  "approval.list": Empty;
  "approval.accept": { id: string };
  "approval.reject": { id: string; reason?: string };
  "history.revert": { revision: number; expectedRevision: number };
  "agent.create_token": {
    name: string;
    scopes: readonly AgentScope[];
    requireApproval: readonly AgentScope[];
  };
  "agent.list_tokens": Empty;
  "agent.revoke_token": { name: string };
}

export type AgentScope = "read" | "write" | "run" | "export";

export type CommandName = keyof typeof OUTPUTS & keyof CommandInputs;
export type CommandOutput<C extends CommandName> = z.infer<(typeof OUTPUTS)[C]>;
export type { AgentTokenInfo, EditOp };
