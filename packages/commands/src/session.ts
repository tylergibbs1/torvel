import {
  type ErrorInfo,
  type ExperimentResult,
  ExperimentResult as ExperimentResultSchema,
  ExperimentResultV1,
  type RunHistory,
  RunManifest,
  TorvelError,
} from "@torvel/contracts";
import type { HistoryRequest } from "@torvel/engine";
import {
  createInProcessExecutor,
  type ReplicationExecutor,
  upgradeResult,
} from "@torvel/experiments";
import { withViewerValues } from "@torvel/model";
import {
  Autosaver,
  DEFAULT_RESULT_RETENTION,
  type ExperimentId,
  isRunId,
  loadResult,
  type ProjectFiles,
  type RecentProjects,
  type RecoverySnapshot,
  type RecoveryStore,
  type ResultId,
  ResultRetention,
  type RunId,
  saveResult,
} from "@torvel/persistence";
import { z } from "zod";
import { type Actor, actorLabel } from "./actor.ts";
import { Approvals } from "./approvals.ts";
import { AuditLog, summarizeInput } from "./audit.ts";
import type { Command, CommandContext, Committed } from "./command.ts";
import { AgentTokens } from "./credentials.ts";
import { diffProjects, type SemanticDiff, summarizeDiff } from "./diff.ts";
import { invalidInput, toErrorInfo } from "./errors.ts";
import { Emitter, type SessionEvent } from "./events.ts";
import { History } from "./history.ts";
import { JobTable } from "./jobs.ts";
import { checkRoot, resolveUserPath } from "./paths.ts";
import type { PresenceGate } from "./presence.ts";
import { PresenceCommand, type PresenceLevel } from "./presence-wire.ts";
import { RemoteWorkers } from "./remote-workers.ts";
import {
  ExperimentManifest,
  type ExperimentRecord,
  type RunRecord,
  StoredRunBody,
} from "./results.ts";
import { FULL_ACCESS, type PermissionPolicy, READ_ONLY } from "./scope.ts";
import { suggestingErrors, unknownCommandMessage } from "./suggest.ts";
import { ViewCaptures } from "./view.ts";
import { ViewerOverlay } from "./viewer-overlay.ts";
import type { WorkspaceSnapshot } from "./workspace.ts";

/**
 * "edit": the usual. "view": the project is open read-only: every edit command is refused
 * (defineEdit composes the check into its `enabled`, so no spec can drop it), project.save is
 * refused, and results stay in memory, so a viewer session never writes to the project folder.
 */
export type DocumentAccess = "edit" | "view";

export interface OpenDocument {
  readonly files: ProjectFiles;
  /** Project directory, or null until first saved. */
  readonly dir: string | null;
  readonly access: DocumentAccess;
}

export type CommandResult =
  | { readonly ok: true; readonly output: unknown }
  | { readonly ok: false; readonly error: ErrorInfo };

/** Per-call extras that come from the transport, not the command input. */
export interface DispatchOptions {
  /** A human-presence proof minted by the desktop main process (presence.ts). */
  readonly presenceProof?: string | null;
}

/** The document change a write handler asked for; applied only once the whole command succeeded. */
type Staged =
  | { readonly kind: "edit"; readonly next: ProjectFiles }
  | { readonly kind: "travel"; readonly direction: "undo" | "redo" };

export interface Registry {
  get(name: string): Command | undefined;
  list(): readonly Command[];
}

export interface SessionOptions {
  readonly registry: Registry;
  /** Runs experiment replications; the session closes it on dispose. Default: in-process. */
  readonly executor?: ReplicationExecutor;
  /** Policy for MCP actors. Default: read-only. GUI and CLI always have full access. */
  readonly agentPolicy?: PermissionPolicy;
  /**
   * Folders the user named for MCP actors (`--root`): everything inside is in
   * reach. Default: none.
   */
  readonly fileRoots?: readonly string[];
  /**
   * Folders the session chose for MCP actors (e.g. a scratch folder), where
   * hidden files and node_modules stay out of reach. The open project's folder
   * always counts as one. Default: the current working directory when no
   * fileRoots are given, unless it is a filesystem root or the home folder.
   */
  readonly implicitRoots?: readonly string[];
  readonly approvalTimeoutMs?: number;
  /** How long view.capture waits for a window to render. Default 15 s. */
  readonly viewCaptureTimeoutMs?: number;
  /**
   * Checks human-presence proofs for privileged GUI commands. Set when the
   * desktop app spawned the server; null (plain browser, CLI, tests): approvals
   * in the GUI are not presence-protected.
   */
  readonly presence?: PresenceGate | null;
  /**
   * Where crash-recovery copies live (outside project folders) and the
   * autosave debounce (null: never autosave, only offer existing copies).
   * Default null: no recovery at all.
   */
  readonly recovery?: {
    readonly store: RecoveryStore;
    readonly autosaveDelayMs: number | null;
  } | null;
  /** How many results the project's runs/ folder keeps. Default 50. */
  readonly keepResults?: number;
  /** Recently opened and saved projects (project.recent). Default null: none kept. */
  readonly recent?: RecentProjects | null;
  /**
   * Who hosts the session: "local" (a CLI or MCP process of its own) or
   * "server" (the HTTP server behind the GUI, which agents connect to).
   * Default "local". Reported by system.version.
   */
  readonly host?: "local" | "server";
}

interface PendingAutosave {
  readonly dir: string;
  readonly snapshot: RecoverySnapshot;
}

interface EditMeta {
  readonly command: string;
  readonly actor: Actor;
}

const MAX_RESULTS_IN_MEMORY = 50;

/** A stored experiment result; one saved before Holm families (version 1) is re-judged on read. */
const StoredExperimentResult = z.union([
  ExperimentResultSchema,
  ExperimentResultV1.transform(upgradeResult),
]);

/** Inserts into an insertion-ordered map, dropping the oldest entry beyond the bound. */
function remember<K, V>(map: Map<K, V>, key: K, value: V): void {
  map.set(key, value);
  if (map.size > MAX_RESULTS_IN_MEMORY) {
    const oldest = map.keys().next();
    if (!oldest.done) map.delete(oldest.value);
  }
}

/**
 * One open project and everything that happens to it: revisions, undo/redo,
 * audit, jobs, results and pending approvals. Every surface calls `dispatch`.
 */
export class Session {
  readonly events = new Emitter<SessionEvent>();
  readonly audit = new AuditLog();
  readonly history = new History();
  readonly jobs: JobTable;
  readonly approvals: Approvals;
  /** Windows that can render the view for view.capture, and requests waiting on them. */
  readonly views: ViewCaptures;
  readonly executor: ReplicationExecutor;
  readonly fileRoots: readonly string[];
  readonly implicitRoots: readonly string[];
  readonly recoveryStore: RecoveryStore | null;
  readonly recent: RecentProjects | null;
  readonly agentTokens = new AgentTokens();
  /** Remote workers experiments and studies run on (workers.connect); none: they run here. */
  readonly workers = new RemoteWorkers();
  /** Policy for MCP actors without a token-bound policy (local stdio sessions). */
  agentPolicy: PermissionPolicy;
  /** What the GUI last said the user is looking at (workspace.publish / workspace.get). */
  workspace: WorkspaceSnapshot = { workspace: null, updatedAt: null };
  /** Non-null when privileged GUI commands need a presence proof (desktop app). */
  readonly presence: PresenceGate | null;
  /** A viewer's parameter changes (viewer.set); runs and experiments use them via runFiles. */
  readonly viewer = new ViewerOverlay();

  private readonly registry: Registry;
  private doc: OpenDocument | null = null;
  private savedFiles: ProjectFiles | null = null;
  private rev = 0;
  private stepId = 0;
  private readonly runs = new Map<RunId, RunRecord>();
  private readonly experiments = new Map<
    ExperimentId,
    { result: ExperimentResult; revision: number | null; baseModelHash: string }
  >();
  /** Project folder each in-memory result was stored in. */
  private readonly storedIn = new Map<ResultId, string>();
  private readonly retention: ResultRetention;
  private writeQueue: Promise<unknown> = Promise.resolve();
  private readonly autosaver: Autosaver<PendingAutosave> | null;
  /** See SessionOptions.host. */
  readonly host: "local" | "server";

  constructor(options: SessionOptions) {
    this.registry = options.registry;
    this.host = options.host ?? "local";
    this.executor = options.executor ?? createInProcessExecutor();
    this.agentPolicy = options.agentPolicy ?? READ_ONLY;
    this.presence = options.presence ?? null;
    this.fileRoots = options.fileRoots ?? [];
    this.implicitRoots =
      options.implicitRoots ??
      (options.fileRoots === undefined && checkRoot(process.cwd()) === null ? [process.cwd()] : []);
    this.jobs = new JobTable((job, finished) =>
      this.events.emit({ type: finished ? "job.finished" : "job.progress", job }),
    );
    this.approvals = new Approvals(options.approvalTimeoutMs ?? 10 * 60_000, (id, decision) =>
      this.events.emit({ type: "approval.resolved", id, decision }),
    );
    this.views = new ViewCaptures(options.viewCaptureTimeoutMs ?? 15_000, (requestId, request) =>
      this.events.emit({ type: "view.capture_requested", requestId, request }),
    );
    this.retention = ResultRetention.parse({
      ...DEFAULT_RESULT_RETENTION,
      maxResults: options.keepResults ?? DEFAULT_RESULT_RETENTION.maxResults,
    });
    this.recent = options.recent ?? null;
    const recovery = options.recovery ?? null;
    this.recoveryStore = recovery?.store ?? null;
    const store = this.recoveryStore;
    this.autosaver =
      store === null || recovery?.autosaveDelayMs == null
        ? null
        : new Autosaver<PendingAutosave>({
            delayMs: recovery.autosaveDelayMs,
            write: (p) => store.write(p.dir, p.snapshot),
            onError: () => {},
            prepare: () => store.removeStaleTemps(),
          });
  }

  /**
   * Resolves once any scheduled crash-recovery copy has been written (and the stale temps an
   * earlier, killed process left in the store have been removed).
   */
  flushAutosave(): Promise<void> {
    return this.autosaver?.flush() ?? Promise.resolve();
  }

  /** Where the next experiment or study runs: the remote workers, else this process. */
  get experimentExecutor(): ReplicationExecutor {
    return this.workers.executorOr(this.executor);
  }

  get revision(): number {
    return this.rev;
  }

  get document(): OpenDocument | null {
    return this.doc;
  }

  get commands(): readonly Command[] {
    return this.registry.list();
  }

  requireDoc(): OpenDocument {
    if (this.doc === null) {
      throw new TorvelError(
        "no_project",
        "No project is open. Use project.open, project.new or sample.open first.",
      );
    }
    return this.doc;
  }

  /**
   * The files runs and experiments use: the open project with the viewer's changes applied
   * (withViewerValues). Without changes, the open files themselves.
   */
  runFiles(): ProjectFiles {
    const files = this.requireDoc().files;
    if (this.viewer.isEmpty) return files;
    const applied = withViewerValues(files.project, this.viewer.current);
    if (!applied.ok) {
      throw new TorvelError(
        "validation_failed",
        `The viewer's changes do not apply: ${applied.issues[0]?.message ?? "invalid"}. viewer.reset clears them.`,
        applied.issues,
      );
    }
    return { ...files, project: applied.project };
  }

  isDirty(): boolean {
    return this.doc !== null && this.doc.files !== this.savedFiles;
  }

  /** GUI and CLI: full access. Agents: their token's policy, else the session's agent policy. */
  policyFor(actor: Actor): PermissionPolicy {
    return actor.kind === "mcp"
      ? (this.agentTokens.policyOf(actor) ?? this.agentPolicy)
      : FULL_ACCESS;
  }

  resolvePath(actor: Actor, path: string): string {
    return resolveUserPath(actor, path, {
      explicit: this.fileRoots,
      implicit: [...this.implicitRoots, ...(this.doc?.dir ? [this.doc.dir] : [])],
    });
  }

  /** Parses, authorizes and runs one command. Never throws; failures come back as error info. */
  async dispatch(
    name: string,
    rawInput: unknown,
    actor: Actor,
    options: DispatchOptions = {},
  ): Promise<CommandResult> {
    const command = this.registry.get(name);
    const revisionBefore = this.rev;
    let diff: SemanticDiff | null = null;
    let presence: PresenceLevel | null = null;
    let approvalId: string | null = null;
    const record = (ok: boolean, error: ErrorInfo | null) => {
      // GUI reads, and anyone's read of what the GUI shows (the MCP server reads
      // it after every tool call), are not activity worth listing.
      if (ok && command?.scope === "read" && (actor.kind === "gui" || name === "workspace.get"))
        return;
      const entry = this.audit.append({
        at: new Date().toISOString(),
        actor: actorLabel(actor),
        command: name,
        scope: command?.scope ?? "read",
        input: summarizeInput(rawInput),
        ok,
        errorCode: error?.code ?? null,
        revisionBefore,
        revisionAfter: this.rev,
        diff,
        simTimeMs: this.jobs.playbackTime(),
        ...(presence === null ? {} : { presence }),
        ...(approvalId === null ? {} : { approvalId }),
      });
      this.events.emit({ type: "audit.appended", entry });
    };
    try {
      if (command === undefined) {
        throw new TorvelError(
          "unknown_command",
          unknownCommandMessage(
            name,
            this.registry.list().map((c) => c.name),
          ),
        );
      }
      const parsed = command.input.safeParse(rawInput ?? {}, { error: suggestingErrors });
      if (!parsed.success) throw invalidInput(parsed.error, name);
      const input = parsed.data as Record<string, unknown>;
      this.authorize(command, actor);
      presence = this.checkPresence(command, input, actor, options.presenceProof ?? null);
      const enabled = command.enabled(this);
      if (!enabled.ok) throw new TorvelError(enabled.code, enabled.reason);
      if (this.policyFor(actor).requireApproval.has(command.scope)) {
        const { approval, decided } = this.requestApproval(command, input, rawInput, actor);
        approvalId = approval.id;
        await decided;
      }
      const run = async () => {
        if (command.revisioned) this.checkRevision(input.expectedRevision as number);
        // The handler only stages its document change; it is applied after the
        // handler and the output check succeed, so a failed write changes nothing.
        let staged: Staged | null = null;
        const stage = (next: Staged) => {
          if (staged !== null) throw new Error(`${name} tried to commit twice`);
          staged = next;
        };
        const ctx: CommandContext = {
          session: this,
          actor,
          commit: (next) => {
            stage({ kind: "edit", next });
            return this.previewEdit(next);
          },
          travel: (direction) => {
            const preview = this.previewTravel(direction);
            if (preview !== null) stage({ kind: "travel", direction });
            return preview;
          },
        };
        const out = await command.execute(input, ctx);
        const checked = command.output.safeParse(out);
        if (!checked.success) {
          throw new Error(`${name} broke its output contract: ${checked.error.message}`);
        }
        if (staged !== null) diff = this.applyStaged(staged, { command: name, actor }).diff;
        return checked.data;
      };
      const output = command.scope === "write" ? await this.serialize(run) : await run();
      record(true, null);
      return { ok: true, output };
    } catch (err) {
      const info = toErrorInfo(err);
      const error: ErrorInfo = command?.scope === "write" ? { ...info, applied: false } : info;
      record(false, error);
      return { ok: false, error };
    }
  }

  /** Null when the command needs no presence here; the proof's level when it does and is valid. */
  private checkPresence(
    command: Command,
    input: unknown,
    actor: Actor,
    proof: string | null,
  ): PresenceLevel | null {
    const rule = command.presence;
    if (rule === null || this.presence === null || actor.kind !== "gui") return null;
    if (!rule.required(input, this)) return null;
    const presenceCommand = PresenceCommand.parse(command.name);
    return this.presence.consume(proof, presenceCommand, rule.target(input)).presence;
  }
  private authorize(command: Command, actor: Actor): void {
    if (command.actors !== null && !command.actors.includes(actor.kind)) {
      throw new TorvelError(
        "permission_denied",
        `${command.name} can only be used from: ${command.actors.join(", ")}`,
      );
    }
    if (!this.policyFor(actor).granted.has(command.scope)) {
      throw new TorvelError(
        "permission_denied",
        `${command.name} needs the "${command.scope}" scope, which ${actorLabel(actor)} has not been granted. Ask the user to grant it (a new agent token with that scope, or MCP --allow ${command.scope} for a local session).`,
      );
    }
  }

  /** Queues the command for the user's decision; `decided` settles when they decide. */
  private requestApproval(command: Command, input: unknown, rawInput: unknown, actor: Actor) {
    let preview: SemanticDiff | null = null;
    if (command.preview && this.doc) {
      try {
        preview = command.preview(input, this);
      } catch {
        preview = null;
      }
    }
    const { approval, decided } = this.approvals.request({
      actor: actorLabel(actor),
      command: command.name,
      scope: command.scope,
      input: summarizeInput(rawInput),
      diff: preview,
      createdAt: new Date().toISOString(),
    });
    this.events.emit({ type: "approval.pending", approval });
    return { approval, decided };
  }

  private serialize<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.writeQueue.then(fn, fn);
    this.writeQueue = next.catch(() => {});
    return next;
  }

  checkRevision(expected: number): void {
    if (expected !== this.rev) {
      throw new TorvelError(
        "conflict",
        `The model is at revision ${this.rev}, not ${expected}. Re-read it (model.inspect) and retry against the current revision.`,
      );
    }
  }

  private bump(command: string, actor: Actor, diff: SemanticDiff | null): number {
    this.rev++;
    this.events.emit({
      type: "revision.changed",
      revision: this.rev,
      command,
      actor: actorLabel(actor),
      diff,
    });
    const doc = this.doc;
    if (doc?.dir && this.autosaver) {
      const dir = doc.dir;
      if (this.isDirty()) {
        this.autosaver.schedule({ dir, snapshot: { ...doc.files, revision: this.rev } });
      } else {
        // Back to the saved state (an undo, say): no edit is left to recover.
        void this.autosaver.discard(() => this.recoveryStore?.clear(dir) ?? Promise.resolve());
      }
    }
    return this.rev;
  }

  /** What committing `next` would produce, without changing anything. */
  private previewEdit(next: ProjectFiles): Committed {
    const diff = diffProjects(this.requireDoc().files, next);
    return { revision: diff.entries.length === 0 ? this.rev : this.rev + 1, diff };
  }

  private previewTravel(direction: "undo" | "redo"): Committed | null {
    const doc = this.requireDoc();
    const step = this.history.peek(direction);
    if (step === null) return null;
    const target = direction === "undo" ? step.before : step.after;
    return { revision: this.rev + 1, diff: diffProjects(doc.files, target) };
  }

  private applyStaged(staged: Staged, meta: EditMeta): Committed {
    if (staged.kind === "edit") return this.commitEdit(staged.next, meta);
    const done = this.travel(staged.direction, meta);
    if (done === null) throw new Error(`${meta.command} found nothing to ${staged.direction}`);
    return done;
  }

  private commitEdit(next: ProjectFiles, meta: EditMeta): Committed {
    const doc = this.requireDoc();
    const diff = diffProjects(doc.files, next);
    // An edit that changes nothing is not a transaction: no undo step, same revision.
    if (diff.entries.length === 0) return { revision: this.rev, diff };
    this.history.push({
      id: ++this.stepId,
      revision: this.rev + 1,
      command: meta.command,
      actor: actorLabel(meta.actor),
      at: new Date().toISOString(),
      summary: summarizeDiff(diff),
      diff,
      before: doc.files,
      after: next,
    });
    this.doc = { ...doc, files: next };
    return { revision: this.bump(meta.command, meta.actor, diff), diff };
  }

  /** Undo (or redo) the latest step. Returns null when there is nothing to undo. */
  private travel(direction: "undo" | "redo", meta: EditMeta): Committed | null {
    const doc = this.requireDoc();
    const step = direction === "undo" ? this.history.undo() : this.history.redo();
    if (step === null) return null;
    const target = direction === "undo" ? step.before : step.after;
    const diff = diffProjects(doc.files, target);
    this.doc = { ...doc, files: target };
    return { revision: this.bump(meta.command, meta.actor, diff), diff };
  }

  /** Replaces the whole document (open, new, sample). Clears history; bumps the revision. */
  replaceDocument(doc: OpenDocument, meta: EditMeta, saved: boolean): number {
    this.history.clear();
    // Write, never drop, the replaced project's pending copy: discarding unsaved work (switching
    // projects after "Don't save") keeps it recoverable until that project is next opened.
    void this.autosaver?.flush();
    this.viewer.forget();
    this.doc = doc;
    this.savedFiles = saved ? doc.files : null;
    return this.bump(meta.command, meta.actor, null);
  }

  ensureDiscardable(discardUnsaved: boolean): void {
    if (this.isDirty() && !discardUnsaved) {
      throw new TorvelError(
        "unsaved_changes",
        "The open project has unsaved changes. Save it first or pass discardUnsaved: true.",
      );
    }
  }

  /** Records a save: drops the recovery copy and stores results not yet in this folder. */
  async markSaved(dir: string, files: ProjectFiles): Promise<void> {
    await this.autosaver?.cancel();
    if (this.doc && this.doc.files === files) {
      this.doc = { files, dir, access: this.doc.access };
      this.savedFiles = files;
    }
    await this.recoveryStore?.clear(dir);
    for (const record of this.runs.values()) await this.storeRun(record);
    for (const [experimentId, e] of this.experiments) {
      await this.storeExperiment({ experimentId, ...e });
    }
  }

  emitSnapshot(event: Extract<SessionEvent, { type: "run.snapshot" }>): void {
    this.events.emit(event);
  }

  /** Recorded history of a playback job, or null if `jobId` is not a known playback. */
  playbackHistory(jobId: string, request: HistoryRequest): RunHistory | null {
    return this.jobs.find(jobId)?.playback?.history(request) ?? null;
  }

  /** Keeps a finished run and stores it in the project's runs/ folder. Returns a storage warning. */
  async addRun(record: RunRecord): Promise<string | null> {
    remember(this.runs, record.runId, record);
    return this.storeRun(record);
  }

  async addExperiment(record: ExperimentRecord): Promise<string | null> {
    remember(this.experiments, record.experimentId, {
      result: record.result,
      revision: record.revision,
      baseModelHash: record.baseModelHash,
    });
    return this.storeExperiment(record);
  }

  async getRun(runId: RunId): Promise<RunRecord> {
    const cached = this.runs.get(runId);
    if (cached) return cached;
    const stored = await loadResult(this.storedDir(runId), runId, {
      manifest: RunManifest,
      summary: StoredRunBody,
    });
    return { runId, manifest: stored.manifest, ...stored.summary };
  }

  /** The session revision an in-memory experiment ran on; null for one read from disk. */
  experimentRevision(experimentId: ExperimentId): number | null {
    return this.experiments.get(experimentId)?.revision ?? null;
  }

  /** The base model an experiment ran on (`baseModelHash`); null for one stored before it was recorded. */
  async experimentBaseModelHash(experimentId: ExperimentId): Promise<string | null> {
    const cached = this.experiments.get(experimentId);
    if (cached) return cached.baseModelHash;
    const stored = await loadResult(this.storedDir(experimentId), experimentId, {
      manifest: ExperimentManifest,
      summary: StoredExperimentResult,
    });
    return stored.manifest.baseModelHash ?? null;
  }

  async getExperiment(experimentId: ExperimentId): Promise<ExperimentResult> {
    const cached = this.experiments.get(experimentId);
    if (cached) return cached.result;
    const stored = await loadResult(this.storedDir(experimentId), experimentId, {
      manifest: ExperimentManifest,
      summary: StoredExperimentResult,
    });
    return stored.summary;
  }

  memoryRuns(): readonly RunRecord[] {
    return [...this.runs.values()];
  }

  memoryExperiments(): readonly ExperimentRecord[] {
    return [...this.experiments].map(([experimentId, e]) => ({ experimentId, ...e }));
  }

  private storedDir(id: ResultId): string {
    const dir = this.doc?.dir;
    if (!dir) throw new TorvelError("not_found", `No ${isRunId(id) ? "run" : "experiment"} ${id}`);
    return dir;
  }

  private storeRun(record: RunRecord): Promise<string | null> {
    return this.store(record.runId, record.manifest, {
      summary: record.summary,
      replications: record.replications,
    });
  }

  private storeExperiment({
    experimentId,
    result,
    baseModelHash,
  }: ExperimentRecord): Promise<string | null> {
    const manifest: ExperimentManifest = {
      manifestVersion: 1,
      kind: "experiment",
      name: result.definition.name,
      status: result.status,
      seeds: result.seeds,
      arms: result.arms.map((a) => ({ id: a.id, modelHash: a.manifest?.modelHash ?? null })),
      baseModelHash,
    };
    return this.store(experimentId, manifest, result);
  }

  private async store(id: ResultId, manifest: unknown, summary: unknown): Promise<string | null> {
    const dir = this.doc?.access === "edit" ? this.doc.dir : null;
    if (!dir || this.storedIn.get(id) === dir) return null;
    try {
      await saveResult(dir, { id, manifest, summary }, this.retention);
      this.storedIn.set(id, dir);
      return null;
    } catch (err) {
      return toErrorInfo(err).message;
    }
  }

  /** Stops jobs, expires approvals and flushes autosave. */
  async dispose(): Promise<void> {
    this.jobs.cancelAll();
    this.approvals.expireAll();
    this.views.expireAll();
    await this.autosaver?.flush();
    await this.executor.close();
  }
}
