import {
  type ErrorInfo,
  type ExperimentResult,
  ExperimentResult as ExperimentResultSchema,
  RunManifest,
  UnbuiltError,
} from "@unbuilt/contracts";
import { createInProcessExecutor, type ReplicationExecutor } from "@unbuilt/experiments";
import {
  Autosaver,
  DEFAULT_RESULT_RETENTION,
  type ExperimentId,
  isRunId,
  loadResult,
  type ProjectFiles,
  type RecoverySnapshot,
  type RecoveryStore,
  type ResultId,
  ResultRetention,
  type RunId,
  saveResult,
} from "@unbuilt/persistence";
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
import { resolveUserPath } from "./paths.ts";
import {
  ExperimentManifest,
  type ExperimentRecord,
  type RunRecord,
  StoredRunBody,
} from "./results.ts";
import { FULL_ACCESS, type PermissionPolicy, READ_ONLY } from "./scope.ts";

export interface OpenDocument {
  readonly files: ProjectFiles;
  /** Project directory, or null until first saved. */
  readonly dir: string | null;
}

export type CommandResult =
  | { readonly ok: true; readonly output: unknown }
  | { readonly ok: false; readonly error: ErrorInfo };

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
  /** Folders MCP actors may read and write. Default: the current working directory. */
  readonly fileRoots?: readonly string[];
  readonly approvalTimeoutMs?: number;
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
  readonly executor: ReplicationExecutor;
  readonly fileRoots: readonly string[];
  readonly recoveryStore: RecoveryStore | null;
  readonly agentTokens = new AgentTokens();
  /** Policy for MCP actors without a token-bound policy (local stdio sessions). */
  agentPolicy: PermissionPolicy;

  private readonly registry: Registry;
  private doc: OpenDocument | null = null;
  private savedFiles: ProjectFiles | null = null;
  private rev = 0;
  private stepId = 0;
  private readonly runs = new Map<RunId, RunRecord>();
  private readonly experiments = new Map<
    ExperimentId,
    { result: ExperimentResult; revision: number | null }
  >();
  /** Project folder each in-memory result was stored in. */
  private readonly storedIn = new Map<ResultId, string>();
  private readonly retention: ResultRetention;
  private writeQueue: Promise<unknown> = Promise.resolve();
  private readonly autosaver: Autosaver<PendingAutosave> | null;

  constructor(options: SessionOptions) {
    this.registry = options.registry;
    this.executor = options.executor ?? createInProcessExecutor();
    this.agentPolicy = options.agentPolicy ?? READ_ONLY;
    this.fileRoots = options.fileRoots ?? [process.cwd()];
    this.jobs = new JobTable((job, finished) =>
      this.events.emit({ type: finished ? "job.finished" : "job.progress", job }),
    );
    this.approvals = new Approvals(options.approvalTimeoutMs ?? 10 * 60_000, (id, decision) =>
      this.events.emit({ type: "approval.resolved", id, decision }),
    );
    this.retention = ResultRetention.parse({
      ...DEFAULT_RESULT_RETENTION,
      maxResults: options.keepResults ?? DEFAULT_RESULT_RETENTION.maxResults,
    });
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
          });
  }

  /** Resolves once any scheduled crash-recovery copy has been written. */
  flushAutosave(): Promise<void> {
    return this.autosaver?.flush() ?? Promise.resolve();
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
      throw new UnbuiltError(
        "no_project",
        "No project is open. Use project.open, project.new or sample.open first.",
      );
    }
    return this.doc;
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
    return resolveUserPath(actor, path, [
      ...this.fileRoots,
      ...(this.doc?.dir ? [this.doc.dir] : []),
    ]);
  }

  /** Parses, authorizes and runs one command. Never throws; failures come back as error info. */
  async dispatch(name: string, rawInput: unknown, actor: Actor): Promise<CommandResult> {
    const command = this.registry.get(name);
    const revisionBefore = this.rev;
    let diff: SemanticDiff | null = null;
    const record = (ok: boolean, error: ErrorInfo | null) => {
      if (ok && command?.scope === "read" && actor.kind === "gui") return;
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
      });
      this.events.emit({ type: "audit.appended", entry });
    };
    try {
      if (command === undefined) {
        throw new UnbuiltError(
          "unknown_command",
          `Unknown command "${name}". catalog.list lists every command.`,
        );
      }
      const parsed = command.input.safeParse(rawInput ?? {});
      if (!parsed.success) throw invalidInput(parsed.error, name);
      const input = parsed.data as Record<string, unknown>;
      this.authorize(command, actor);
      const enabled = command.enabled(this);
      if (!enabled.ok) throw new UnbuiltError(enabled.code, enabled.reason);
      if (this.policyFor(actor).requireApproval.has(command.scope)) {
        await this.awaitApproval(command, input, rawInput, actor);
      }
      const run = async () => {
        if (command.revisioned) this.checkRevision(input.expectedRevision as number);
        let committed = false;
        const once = () => {
          if (committed) throw new Error(`${name} tried to commit twice`);
          committed = true;
        };
        const meta = { command: name, actor };
        const ctx: CommandContext = {
          session: this,
          actor,
          commit: (next) => {
            once();
            const c = this.commitEdit(next, meta);
            diff = c.diff;
            return c;
          },
          travel: (direction) => {
            once();
            const c = this.travel(direction, meta);
            diff = c?.diff ?? null;
            return c;
          },
        };
        const out = await command.execute(input, ctx);
        const checked = command.output.safeParse(out);
        if (!checked.success) {
          throw new Error(`${name} broke its output contract: ${checked.error.message}`);
        }
        return checked.data;
      };
      const output = command.scope === "write" ? await this.serialize(run) : await run();
      record(true, null);
      return { ok: true, output };
    } catch (err) {
      const error = toErrorInfo(err);
      record(false, error);
      return { ok: false, error };
    }
  }

  private authorize(command: Command, actor: Actor): void {
    if (command.actors !== null && !command.actors.includes(actor.kind)) {
      throw new UnbuiltError(
        "permission_denied",
        `${command.name} can only be used from: ${command.actors.join(", ")}`,
      );
    }
    if (!this.policyFor(actor).granted.has(command.scope)) {
      throw new UnbuiltError(
        "permission_denied",
        `${command.name} needs the "${command.scope}" scope, which ${actorLabel(actor)} has not been granted. Ask the user to grant it (a new agent token with that scope, or MCP --allow ${command.scope} for a local session).`,
      );
    }
  }

  private async awaitApproval(
    command: Command,
    input: unknown,
    rawInput: unknown,
    actor: Actor,
  ): Promise<void> {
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
    await decided;
  }

  private serialize<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.writeQueue.then(fn, fn);
    this.writeQueue = next.catch(() => {});
    return next;
  }

  checkRevision(expected: number): void {
    if (expected !== this.rev) {
      throw new UnbuiltError(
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
    if (this.doc?.dir && this.autosaver && this.isDirty()) {
      this.autosaver.schedule({
        dir: this.doc.dir,
        snapshot: { ...this.doc.files, revision: this.rev },
      });
    }
    return this.rev;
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
    void this.autosaver?.cancel();
    this.doc = doc;
    this.savedFiles = saved ? doc.files : null;
    return this.bump(meta.command, meta.actor, null);
  }

  ensureDiscardable(discardUnsaved: boolean): void {
    if (this.isDirty() && !discardUnsaved) {
      throw new UnbuiltError(
        "unsaved_changes",
        "The open project has unsaved changes. Save it first or pass discardUnsaved: true.",
      );
    }
  }

  /** Records a save: drops the recovery copy and stores results not yet in this folder. */
  async markSaved(dir: string, files: ProjectFiles): Promise<void> {
    await this.autosaver?.cancel();
    if (this.doc && this.doc.files === files) {
      this.doc = { files, dir };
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

  /** Keeps a finished run and stores it in the project's runs/ folder. Returns a storage warning. */
  async addRun(record: RunRecord): Promise<string | null> {
    remember(this.runs, record.runId, record);
    return this.storeRun(record);
  }

  async addExperiment(record: ExperimentRecord): Promise<string | null> {
    remember(this.experiments, record.experimentId, {
      result: record.result,
      revision: record.revision,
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

  async getExperiment(experimentId: ExperimentId): Promise<ExperimentResult> {
    const cached = this.experiments.get(experimentId);
    if (cached) return cached.result;
    const stored = await loadResult(this.storedDir(experimentId), experimentId, {
      manifest: ExperimentManifest,
      summary: ExperimentResultSchema,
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
    if (!dir) throw new UnbuiltError("not_found", `No ${isRunId(id) ? "run" : "experiment"} ${id}`);
    return dir;
  }

  private storeRun(record: RunRecord): Promise<string | null> {
    return this.store(record.runId, record.manifest, {
      summary: record.summary,
      replications: record.replications,
    });
  }

  private storeExperiment({ experimentId, result }: ExperimentRecord): Promise<string | null> {
    const manifest: ExperimentManifest = {
      manifestVersion: 1,
      kind: "experiment",
      name: result.definition.name,
      status: result.status,
      seeds: result.seeds,
      arms: result.arms.map((a) => ({ id: a.id, modelHash: a.manifest?.modelHash ?? null })),
    };
    return this.store(experimentId, manifest, result);
  }

  private async store(id: ResultId, manifest: unknown, summary: unknown): Promise<string | null> {
    const dir = this.doc?.dir;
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
    await this.autosaver?.flush();
    await this.executor.close();
  }
}
