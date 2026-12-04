import {
  AgentTokenInfo,
  Alert,
  AuditPage,
  type EditOp,
  JobStatus,
  MovementRunResult,
  NewIssue,
  PendingApproval,
  SemanticDiff,
  type ViewCaptureResult,
  type WorkspaceState,
} from "@torvel/commands/wire";
import {
  type DashboardInput,
  type DatasetInput,
  type ExperimentDefinitionInput,
  ExperimentResult,
  Layout,
  type MetricRef,
  MotionLog,
  Project,
  RunHistory,
  RunWarning,
  SimSnapshot,
  TrackLog,
  ValidationIssue,
  ViewerState,
} from "@torvel/contracts";
import { DynamicsDocument, type DynamicsOp, HybridIssue } from "@torvel/hybrid";
import { z } from "zod";
import type { ViewerParameterInput } from "../viewer.ts";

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

const Opened = z
  .object({
    revision: Revision,
    name: z.string(),
    dir: z.string().nullable(),
    recoveryAvailable: z.object({ savedAt: z.string(), revision: Revision }).loose().nullable(),
  })
  .loose();
const Playback = z
  .object({ job: JobStatus, snapshot: SimSnapshot, epoch: z.number().int().nonnegative() })
  .strict();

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
      readOnly: z.boolean(),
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
      baseModelHash: z.string().nullable(),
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

/** The slice of hybrid.run the Dynamics plots read: the first run's series and warnings. */
const HybridRunView = z
  .object({
    runs: z.array(z.object({ warnings: z.array(RunWarning) }).loose()),
    first: z
      .object({
        sd: z
          .object({ times: z.array(z.number()), series: z.record(z.string(), z.array(z.number())) })
          .nullable(),
        abm: z
          .object({
            times: z.array(z.number()),
            counts: z.record(z.string(), z.record(z.string(), z.array(z.number()))),
            track: z
              .object({
                log: TrackLog,
                states: z.array(z.string()),
                extent: z.object({ width: z.number(), height: z.number() }).strict(),
              })
              .strict()
              .optional(),
          })
          .nullable(),
      })
      .loose(),
  })
  .loose();
export type HybridRunView = z.infer<typeof HybridRunView>;

export const OUTPUTS = {
  "project.info": ProjectInfo,
  "project.get": z.object({ revision: Revision, project: Project, layout: Layout }).strict(),
  "project.save": z.object({ dir: z.string(), revision: Revision, savedBy: z.string() }).strict(),
  "sample.open": Opened,
  "project.new": Opened,
  "project.open": Opened,
  "project.recent": z
    .object({
      projects: z.array(
        z
          .object({ path: z.string(), name: z.string(), at: z.string(), exists: z.boolean() })
          .strict(),
      ),
    })
    .strict(),
  "model.apply": z
    .object({
      revision: Revision,
      diff: SemanticDiff,
      validation: ValidationSummary,
      newIssues: z.array(NewIssue),
      alert: Alert,
    })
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
  "simulation.history": RunHistory,
  "simulation.motion": MotionLog,
  "simulation.cancel": JobStatus,
  "simulation.status": JobStatus,
  "movement.run": MovementRunResult,
  "experiment.run": z
    .object({
      jobId: z.string(),
      experimentId: z.string(),
      status: JobStatus.shape.status,
      total: z.number().int(),
      revision: Revision,
      workers: z.number().int().positive(),
    })
    .strict(),
  "experiment.status": z
    .object({ job: JobStatus, experimentId: z.string(), result: ExperimentResult.nullable() })
    .strict(),
  "experiment.cancel": JobStatus,
  "results.get": ResultsGet,
  "results.compare": ResultsCompare,
  "results.export": z
    .object({
      format: z.enum(["csv", "json", "html"]),
      content: z.string(),
      path: z.string().nullable(),
      bytes: z.number().int(),
    })
    .strict(),
  "audit.list": AuditPage,
  "approval.list": z.object({ approvals: z.array(PendingApproval) }).strict(),
  "approval.accept": z.object({ approval: PendingApproval }).strict(),
  "approval.reject": z.object({ approval: PendingApproval }).strict(),
  "history.revert": z.object({ revision: Revision, diff: SemanticDiff }).strict(),
  "agent.create_token": z.object({ token: z.string(), agent: AgentTokenInfo }).strict(),
  "agent.list_tokens": z.object({ agents: z.array(AgentTokenInfo) }).strict(),
  "agent.revoke_token": z.object({ revoked: z.string() }).strict(),
  "workspace.publish": z.object({ updatedAt: z.string() }).strict(),
  "view.capture_reply": z.object({ requestId: z.string() }).strict(),
  "dynamics.get": z
    .object({ revision: Revision, document: DynamicsDocument, issues: z.array(HybridIssue) })
    .strict(),
  "dynamics.apply": z.object({ revision: Revision, issues: z.array(HybridIssue) }).strict(),
  "hybrid.run": HybridRunView,
  "layout.store_underlay": z.object({ asset: z.string() }).strict(),
  "layout.underlay_image": z
    .object({ asset: z.string(), mediaType: z.string(), base64: z.string() })
    .strict(),
  "viewer.parameters": ViewerState,
  "viewer.set": ViewerState,
  "viewer.reset": z.object({ cleared: z.enum(["one", "all"]) }).strict(),
  "viewer.export_scenario": z.object({ path: z.string() }).loose(),
  "viewer.allow": z.object({ revision: Revision }).loose(),
  "viewer.disallow": z.object({ revision: Revision }).loose(),
  "results.list": z
    .object({
      results: z.array(
        z
          .object({
            id: z.string(),
            kind: z.enum(["run", "experiment"]),
            createdAt: z.string(),
            title: z.string(),
            status: z.string(),
          })
          .loose(),
      ),
    })
    .loose(),
  "results.dashboard_set": z.object({ revision: Revision }).loose(),
  "results.dashboard_remove": z.object({ revision: Revision }).loose(),
  "results.dataset_set": z.object({ revision: Revision }).loose(),
} as const;

type Empty = Record<string, never>;
export type SampleName =
  | "production-line"
  | "warehouse"
  | "shift-change"
  | "site-entrance"
  | "demand-line";
/** What the server parses: plain strings where the parsed op has branded ids. */
export type DynamicsOpInput = z.input<typeof DynamicsOp>;
/** What the server parses: plain strings where the parsed op has branded ids. */
export type EditOpInput = z.input<typeof EditOp>;
type JobRef = { jobId: string };

export interface CommandInputs {
  "project.info": Empty;
  "project.get": Empty;
  "project.save": { path?: string };
  "sample.open": { name: SampleName; discardUnsaved?: boolean };
  "project.new": { name: string; discardUnsaved?: boolean };
  "project.open": {
    path: string;
    recover?: boolean;
    discardUnsaved?: boolean;
    readOnly?: boolean;
  };
  "project.recent": Empty;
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
  "simulation.history": JobRef & { fromMs?: number; toMs?: number; maxSegments?: number };
  "simulation.motion": JobRef & { fromMs?: number; toMs?: number };
  "simulation.cancel": JobRef;
  "simulation.status": JobRef;
  "movement.run": {
    duration: { value: number; unit: "ms" | "s" | "min" | "h" };
    seed?: number;
    track?: { sampleMs: number; maxRows?: number };
  };
  "experiment.run": { definition: ExperimentDefinitionInput; wait?: boolean };
  "experiment.status": JobRef;
  "experiment.cancel": JobRef;
  "results.get": { experimentId: string } | { runId: string; includeReplications?: boolean };
  "results.compare": { baseRunId: string; candidateRunId: string; metrics?: MetricRef[] };
  "results.export": { experimentId: string; format: "csv" | "json" | "html" };
  "audit.list": { limit?: number; cursor?: string };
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
  "workspace.publish": { workspace: WorkspaceState };
  "view.capture_reply": { requestId: string; result: ViewCaptureResult };
  "dynamics.get": Empty;
  "dynamics.apply": { ops: readonly DynamicsOpInput[]; expectedRevision: number };
  "hybrid.run": { points?: number; track?: boolean };
  "layout.store_underlay": { level?: string; name: string; base64: string };
  "layout.underlay_image": { asset: string };
  "viewer.parameters": { scenario: string };
  "viewer.set": { scenario: string; values: Readonly<Record<string, number | null>> };
  "viewer.reset": { scenario?: string };
  "viewer.export_scenario": { from: string; id: string; name: string; path: string };
  "viewer.allow": { parameter: ViewerParameterInput; expectedRevision: number };
  "viewer.disallow": { id: string; expectedRevision: number };
  "results.list": { kind?: "run" | "experiment"; limit?: number };
  "results.dashboard_set": { dashboard: DashboardInput; expectedRevision: number };
  "results.dashboard_remove": { id: string; expectedRevision: number };
  "results.dataset_set": { dataset: DatasetInput; expectedRevision: number };
}

export type AgentScope = "read" | "write" | "run" | "export";

export type CommandName = keyof typeof OUTPUTS & keyof CommandInputs;
export type CommandOutput<C extends CommandName> = z.infer<(typeof OUTPUTS)[C]>;
export type { AgentTokenInfo, EditOp };
export type MovementRun = z.infer<typeof MovementRunResult>;
