import type { ValidationIssue } from "@unbuilt/contracts";
import { parameterValue as editorParameterValue } from "../parameter-value.ts";
import { RunFrameStream } from "../share-frame.ts";
import type {
  Collaboration,
  RemoteChange,
  RemoteModel,
  RevisionChange,
  RunOptions,
  Unsubscribe,
  WorkspaceSource,
} from "../source.ts";
import type {
  AgentActivity,
  ExperimentDefinition,
  ExperimentProgress,
  ExperimentResults,
  LogEntry,
  ModelDocument,
  Problem,
  ProjectSummary,
  RunFrame,
  RunSpeed,
  RunStatus,
} from "../types.ts";
import { objectId } from "../types.ts";
import { validateDocument } from "../validate.ts";
import { diffRows } from "./activity.ts";
import { ServerAgentAccess } from "./agent-access.ts";
import { type ConnectionState, type ServerClient, ServerError } from "./client.ts";
import { Latest } from "./emitter.ts";
import {
  defaultExperiment,
  progressOf,
  toExperimentResults,
  toServerDefinition,
} from "./experiments.ts";
import { embeddedQueues, objectsById, type ServerFiles, uiField } from "./mapping/shared.ts";
import { filesToDocument, parameterText, projectSummary } from "./mapping/to-document.ts";
import { diffToOps } from "./mapping/to-ops.ts";
import { documentToFiles, type MappingProblem } from "./mapping/to-project.ts";
import type { CommandInputs, CommandOutput } from "./protocol.ts";
import { RunProjector } from "./run-projector.ts";

/** Schedules `cb` before the next paint; returns a cancel function. */
export type FrameScheduler = (cb: (timestamp: number) => void) => () => void;

const animationFrames: FrameScheduler = (cb) => {
  const id = requestAnimationFrame(cb);
  return () => cancelAnimationFrame(id);
};

export interface ServerSourceOptions {
  /** Sample opened when the server has no project yet. */
  readonly sample?: "production-line" | "warehouse";
  readonly scheduleFrame?: FrameScheduler;
  /** How long `loadProject` waits for the first connection. */
  readonly connectTimeoutMs?: number;
}

/** Model seconds advanced per animation frame at "virtual" speed. */
const VIRTUAL_MS_PER_FRAME = 300_000;
/** Longest wall-clock gap a frame may cover (a background tab must not jump hours). */
const MAX_FRAME_SECONDS = 0.1;

interface ActiveRun {
  readonly token: number;
  jobId: string | null;
  projector: RunProjector;
  status: RunStatus;
  inFlight: boolean;
  pendingStep: boolean;
  lastTs: number;
  carryMs: number;
  cancelFrame: (() => void) | null;
}

interface ActiveExperiment {
  readonly jobId: string;
  readonly experimentId: string;
  readonly definition: ExperimentDefinition;
  /** The project as it was when the experiment started: what its results describe. */
  readonly project: ServerFiles["project"];
  finished: boolean;
}

/**
 * The workspace backed by apps/server. The server owns the model: edits are
 * sent as `model.apply` ops computed against its current files with
 * `expectedRevision`; runs are interactive playbacks advanced once per
 * animation frame; experiments, results and agent activity come from the
 * matching commands and pushed events.
 */
export class ServerWorkspaceSource implements WorkspaceSource {
  private readonly client: ServerClient;
  private readonly scheduleFrame: FrameScheduler;
  private readonly sample: "production-line" | "warehouse";
  private readonly connectTimeoutMs: number;

  private files: ServerFiles | null = null;
  /** The server model the editor's document is based on (loaded, synced or adopted), as the editor sees it. */
  private baseFiles: ServerFiles | null = null;
  /** Model hash of `files`, as project.info reports it. */
  private filesHash: string | null = null;
  /** Changes by others since the editor's base, oldest first. */
  private remoteChanges: RemoteChange[] = [];
  private serverRevision = 0;
  /** Folder the project is saved in, as project.info last reported it. */
  private dir: string | null = null;
  /** Revision the editor's document was loaded or last saved at. */
  private uiRevision = 0;
  /** Set when someone else changed the model since the editor loaded it. */
  private externalChange: string | null = null;
  private ownWrites = 0;
  private writes: Promise<unknown> = Promise.resolve();

  private speed: RunSpeed = 100;
  private runToken = 0;
  private run: ActiveRun | null = null;
  private experiment: ActiveExperiment | null = null;
  private readonly results = new Latest<ExperimentResults | null>(null);
  readonly agents: ServerAgentAccess;
  readonly collaboration: Collaboration;

  private readonly frames = new RunFrameStream();
  private readonly logs = new Latest<readonly LogEntry[]>([]);
  private readonly progress = new Latest<ExperimentProgress>({ status: "idle", replications: [] });
  private readonly remote = new Latest<string | null>(null);
  private readonly revisions = new Set<(change: RevisionChange) => void>();

  constructor(client: ServerClient, options: ServerSourceOptions = {}) {
    this.client = client;
    this.scheduleFrame = options.scheduleFrame ?? animationFrames;
    this.sample = options.sample ?? "production-line";
    this.connectTimeoutMs = options.connectTimeoutMs ?? 10_000;
    this.agents = new ServerAgentAccess(client, client.url);
    this.collaboration = {
      hasLocalEdits: (document) => this.localOps(document).length > 0,
      remote: () => this.remoteModel(),
      takeTheirs: () => this.takeTheirs(),
      keepMine: (document) => this.keepMine(document),
    };
    client.on("revision.changed", (e) => {
      const own = this.ownWrites > 0 && e.actor === "gui";
      if (!own) {
        this.remoteChanges.push({
          revision: e.revision,
          actor: e.actor,
          command: e.command,
          diff: diffRows(e.diff),
        });
        this.markExternal(`${e.actor} ran ${e.command}`);
      }
      // Announced once the files are current, so a listener can read the new model at once.
      void this.refresh()
        .catch(() => null)
        .then(() =>
          this.announceRevision({ revision: e.revision, actor: e.actor, command: e.command, own }),
        );
    });
    client.on("run.snapshot", (e) => {
      const run = this.run;
      if (run?.jobId === e.jobId && run.projector.accept(e.snapshot)) this.publish(run);
    });
    client.on("job.progress", (e) => this.onJob(e.job));
    client.on("job.finished", (e) => this.onJob(e.job));
    let wasOpen = false;
    client.onState((state) => {
      if (state === "open" && wasOpen) void this.resync();
      if (state === "open") wasOpen = true;
    });
  }

  get connection(): ConnectionState {
    return this.client.state;
  }

  /* ---------------- project ---------------- */

  async loadProject(): Promise<{ project: ProjectSummary; document: ModelDocument }> {
    await this.client.ready(this.connectTimeoutMs);
    const info = await this.client.call("project.info", {});
    if (!info.open) await this.write(() => this.client.call("sample.open", { name: this.sample }));
    const files = await this.refresh();
    this.adopt(files);
    return {
      project: projectSummary(files.project, this.serverRevision),
      document: filesToDocument(files),
    };
  }

  async save(
    document: ModelDocument,
    expectedRevision: number,
    options: { readonly dir?: string } = {},
  ): Promise<{ revision: number }> {
    if (expectedRevision !== this.uiRevision) {
      throw new ServerError(
        "conflict",
        `Revision conflict: the editor is at ${expectedRevision}, it last saw ${this.uiRevision}`,
      );
    }
    if (this.externalChange !== null) {
      throw new ServerError(
        "conflict",
        `The model changed on the server (${this.externalChange}). Reload to see it before saving.`,
      );
    }
    await this.sync(document);
    const info = await this.client.call("project.info", {});
    const dir = options.dir ?? (info.open ? info.dir : null);
    if (dir !== null) {
      const saved = await this.write(() =>
        this.client.call("project.save", options.dir === undefined ? {} : { path: options.dir }),
      );
      this.dir = saved.dir;
    }
    this.uiRevision = this.serverRevision;
    return { revision: this.serverRevision };
  }

  async validate(document: ModelDocument): Promise<readonly Problem[]> {
    const files = this.files;
    if (files === null) return validateDocument(document);
    const mapped = documentToFiles(document, files);
    if (!mapped.ok) return mapped.problems.map(mappingProblem);
    const ops = diffToOps(files, mapped.files);
    const kinds = issueContext(mapped.files);
    try {
      const summary =
        ops.length > 0
          ? (await this.client.call("model.diff", { ops })).validation
          : await this.client.call("model.validate", {});
      return summary.issues.map((issue, i) => toProblem(issue, i, kinds));
    } catch (err) {
      if (err instanceof ServerError && err.issues.length > 0) {
        return err.issues.map((issue, i) => toProblem(issue, i, kinds));
      }
      return validateDocument(document);
    }
  }

  /** Called with a description whenever someone else changes the model (null after reload). */
  subscribeRemoteChanges(listener: (change: string | null) => void): Unsubscribe {
    return this.remote.subscribe(listener);
  }

  subscribeRevision(listener: (change: RevisionChange) => void): Unsubscribe {
    this.revisions.add(listener);
    return () => this.revisions.delete(listener);
  }

  subscribeConnection(listener: (state: ConnectionState) => void): Unsubscribe {
    listener(this.client.state);
    return this.client.onState(listener);
  }

  /* ---------------- runs ---------------- */

  startRun(snapshot: ModelDocument, options: RunOptions): void {
    this.stopRun();
    const run: ActiveRun = {
      token: ++this.runToken,
      jobId: null,
      projector: new RunProjector(snapshot, new Map()),
      status: "running",
      inFlight: false,
      pendingStep: false,
      lastTs: 0,
      carryMs: 0,
      cancelFrame: null,
    };
    this.run = run;
    void (async () => {
      try {
        await this.sync(snapshot);
        const files = this.files;
        if (files === null) throw new ServerError("no_project", "No project is open");
        run.projector = new RunProjector(snapshot, embeddedQueues(files));
        const started = await this.client.call("simulation.start", {
          mode: "interactive",
          scenario: options.scenario,
          seed: options.seed,
          horizon: { value: options.horizonSeconds, unit: "s" },
          // Playback shows the whole run; warm-up only matters for statistics.
          warmup: { value: 0, unit: "s" },
        });
        if (this.run !== run) {
          void this.client.call("simulation.cancel", { jobId: started.jobId }).catch(() => {});
          return;
        }
        run.jobId = started.jobId;
        await this.playback(
          run,
          this.client.call("simulation.advance", { jobId: started.jobId, toMs: 0 }),
        );
        if (run.pendingStep) this.stepRun();
        else if (run.status === "running") this.loop(run);
      } catch (err) {
        this.fail(run, err);
      }
    })();
  }

  pauseRun(): void {
    const run = this.run;
    if (run?.status !== "running") return;
    run.status = "paused";
    run.cancelFrame?.();
    run.cancelFrame = null;
    this.publish(run);
  }

  resumeRun(): void {
    const run = this.run;
    if (run?.status !== "paused") return;
    run.status = "running";
    this.publish(run);
    if (run.jobId !== null) this.loop(run);
  }

  stepRun(): void {
    const run = this.run;
    if (!run || run.status === "completed" || run.status === "cancelled" || run.status === "failed")
      return;
    this.pauseRun();
    run.status = "paused";
    const jobId = run.jobId;
    if (jobId === null || run.inFlight) {
      run.pendingStep = jobId === null;
      return;
    }
    run.pendingStep = false;
    void this.playback(run, this.client.call("simulation.step", { jobId, count: 1 })).catch(
      (err: unknown) => this.fail(run, err),
    );
  }

  stopRun(): void {
    const run = this.run;
    if (!run) return;
    this.run = null;
    run.cancelFrame?.();
    if (run.jobId !== null && run.status !== "completed") {
      void this.client.call("simulation.cancel", { jobId: run.jobId }).catch(() => {});
    }
    this.frames.emit(null);
    this.logs.emit([]);
  }

  setRunSpeed(speed: RunSpeed): void {
    this.speed = speed;
    if (this.run) this.publish(this.run);
  }

  subscribeRun(listener: (frame: RunFrame | null) => void): Unsubscribe {
    return this.frames.subscribe(listener);
  }

  subscribeLog(listener: (entries: readonly LogEntry[]) => void): Unsubscribe {
    return this.logs.subscribe(listener);
  }

  location(): string | null {
    return this.dir;
  }

  /* ---------------- collaboration ---------------- */

  modelHash(document: ModelDocument): string | null {
    return this.files !== null && this.localOps(document).length === 0 ? this.filesHash : null;
  }

  /** Mapped back to model files, so a parameter reads exactly as the model holds it now. */
  private readonly mapped = new WeakMap<ModelDocument, ServerFiles | null>();

  parameterValue(document: ModelDocument, object: string, parameter: string): string | null {
    const files = this.files;
    if (files === null) return editorParameterValue(document, object, parameter);
    if (!this.mapped.has(document)) {
      const result = documentToFiles(document, files);
      this.mapped.set(document, result.ok ? result.files : null);
    }
    const mapped = this.mapped.get(document);
    return mapped ? parameterText(mapped.project, object, parameter) : null;
  }

  /** `model.apply` ops that carry the editor's own edits (relative to its base) to the server. */
  private localOps(document: ModelDocument): CommandInputs["model.apply"]["ops"] {
    const base = this.baseFiles;
    if (base === null) return [];
    const mapped = documentToFiles(document, base);
    if (!mapped.ok) {
      throw new ServerError("invalid_input", mapped.problems.map((p) => p.message).join(" "));
    }
    return diffToOps(base, mapped.files);
  }

  private async remoteModel(): Promise<RemoteModel> {
    const files = await this.refresh();
    return {
      project: projectSummary(files.project, this.serverRevision),
      document: filesToDocument(files),
      changes: [...this.remoteChanges],
    };
  }

  private async takeTheirs(): Promise<RemoteModel> {
    const files = await this.refresh();
    this.adopt(files);
    return {
      project: projectSummary(files.project, this.serverRevision),
      document: filesToDocument(files),
      changes: [],
    };
  }

  private async keepMine(document: ModelDocument): Promise<RemoteModel> {
    await this.sync(document);
    return this.takeTheirs();
  }

  /** The editor now shows `files`: it becomes the base and nothing external is pending. */
  private adopt(files: ServerFiles): void {
    // The base is the server model as the editor sees it, so details the editor fills in
    // on load (a default diagram layout, for instance) never count as the editor's edits.
    const seen = documentToFiles(filesToDocument(files), files);
    this.baseFiles = seen.ok ? seen.files : files;
    this.uiRevision = this.serverRevision;
    this.externalChange = null;
    this.remoteChanges = [];
    this.remote.emit(null);
  }

  /* ---------------- experiments & results ---------------- */

  async getExperiment(): Promise<ExperimentDefinition> {
    const files = this.files ?? (await this.refresh());
    return defaultExperiment(files.project, projectSummary(files.project, this.serverRevision));
  }

  runExperiment(definition: ExperimentDefinition, snapshot: ModelDocument): void {
    void (async () => {
      try {
        // The experiment runs on the editor's model, unsaved edits included.
        await this.sync(snapshot);
        const files = this.files ?? (await this.refresh());
        const started = await this.client.call("experiment.run", {
          definition: toServerDefinition(definition, files.project),
        });
        this.experiment = {
          jobId: started.jobId,
          experimentId: started.experimentId,
          definition,
          project: files.project,
          finished: false,
        };
        this.progress.emit(progressOf(definition, 0, "running"));
      } catch {
        this.progress.emit({ status: "cancelled", replications: [] });
      }
    })();
  }

  cancelExperiment(): void {
    const exp = this.experiment;
    if (exp === null) return;
    void this.client.call("experiment.cancel", { jobId: exp.jobId }).catch(() => {});
  }

  subscribeExperiment(listener: (progress: ExperimentProgress) => void): Unsubscribe {
    return this.progress.subscribe(listener);
  }

  subscribeResults(listener: (results: ExperimentResults | null) => void): Unsubscribe {
    return this.results.subscribe(listener);
  }

  /** Reads a finished experiment and publishes it with the model and revision it ran on. */
  private async publishResults(exp: ActiveExperiment): Promise<void> {
    const out = await this.client.call("results.get", { experimentId: exp.experimentId });
    if (out.kind !== "experiment")
      throw new ServerError("bad_response", "Expected an experiment result");
    this.results.emit(toExperimentResults(exp.definition, out.result, exp.project, out.revision));
  }

  /* ---------------- agents ---------------- */

  getAgentActivity(): Promise<readonly AgentActivity[]> {
    return this.agents.load();
  }

  /** Live agent activity, including approvals waiting for the user. */
  subscribeAgentActivity(listener: (activity: readonly AgentActivity[]) => void): Unsubscribe {
    return this.agents.subscribeActivity(listener);
  }

  /* ---------------- internals ---------------- */

  private async refresh(): Promise<ServerFiles> {
    const [doc, info] = await Promise.all([
      this.client.call("project.get", {}),
      this.client.call("project.info", {}),
    ]);
    this.files = { project: doc.project, layout: doc.layout };
    this.filesHash = info.open ? info.modelHash : null;
    this.dir = info.open ? info.dir : null;
    this.serverRevision = doc.revision;
    return this.files;
  }

  private async resync(): Promise<void> {
    const before = this.serverRevision;
    await this.refresh().catch(() => null);
    if (this.serverRevision === before) return;
    const revision = this.serverRevision;
    this.announceRevision({ revision, actor: "server", command: "reconnect", own: false });
    this.markExternal("the server changed while disconnected");
  }

  private announceRevision(change: RevisionChange): void {
    for (const l of this.revisions) l(change);
  }

  private markExternal(change: string): void {
    this.externalChange = change;
    this.remote.emit(change);
  }

  /** Runs one write at a time; events it causes are recognised as the editor's own. */
  private write<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.writes.then(async () => {
      this.ownWrites += 1;
      try {
        return await fn();
      } finally {
        this.ownWrites -= 1;
      }
    });
    this.writes = next.catch(() => null);
    return next;
  }

  /**
   * Sends the editor's own edits (the difference between `document` and its base)
   * to the server as one `model.apply` on the server's current model, so changes
   * others made meanwhile are kept, never overwritten. No call when nothing differs.
   */
  private async sync(document: ModelDocument): Promise<void> {
    await this.write(async () => {
      if (this.files === null) await this.refresh();
      const ops = this.localOps(document);
      if (ops.length === 0) return;
      await this.client.call("model.apply", { ops, expectedRevision: this.serverRevision });
      const files = await this.refresh();
      if (this.externalChange === null) this.adopt(files);
    });
  }

  private loop(run: ActiveRun): void {
    run.lastTs = 0;
    const tick = (ts: number) => {
      run.cancelFrame = null;
      if (this.run !== run || run.status !== "running" || run.jobId === null) return;
      run.cancelFrame = this.scheduleFrame(tick);
      const dt = run.lastTs === 0 ? 0 : Math.min(MAX_FRAME_SECONDS, (ts - run.lastTs) / 1000);
      run.lastTs = ts;
      // Time keeps accruing while a request is in flight, so playback holds the chosen speed.
      run.carryMs += this.speed === "virtual" ? VIRTUAL_MS_PER_FRAME : dt * 1000 * this.speed;
      if (run.inFlight) return;
      const byMs = Math.floor(run.carryMs);
      if (byMs < 1) return;
      run.carryMs -= byMs;
      void this.playback(
        run,
        this.client.call("simulation.advance", { jobId: run.jobId, byMs }),
      ).catch((err: unknown) => this.fail(run, err));
    };
    run.cancelFrame?.();
    run.cancelFrame = this.scheduleFrame(tick);
  }

  private async playback(
    run: ActiveRun,
    call: Promise<CommandOutput<"simulation.advance">>,
  ): Promise<void> {
    run.inFlight = true;
    try {
      const out = await call;
      if (this.run !== run) return;
      run.projector.accept(out.snapshot);
      if (out.snapshot.finished) {
        run.status = "completed";
        run.cancelFrame?.();
        run.cancelFrame = null;
      }
      this.publish(run);
    } finally {
      run.inFlight = false;
    }
  }

  private onJob(job: CommandOutput<"simulation.status">): void {
    const exp = this.experiment;
    if (exp?.jobId === job.jobId) {
      const status: ExperimentProgress["status"] =
        job.status === "completed"
          ? "completed"
          : job.status === "running" || job.status === "queued"
            ? "running"
            : "cancelled";
      if (exp.finished) return;
      if (status !== "completed") {
        if (status === "cancelled") exp.finished = true;
        this.progress.emit(progressOf(exp.definition, job.progress.completed, status));
        return;
      }
      // "Completed" is announced once the results are in, so Results never shows an older run.
      exp.finished = true;
      void this.publishResults(exp).then(
        () => this.progress.emit(progressOf(exp.definition, job.progress.completed, "completed")),
        () => this.progress.emit(progressOf(exp.definition, job.progress.completed, "cancelled")),
      );
      return;
    }
    const run = this.run;
    if (run?.jobId === job.jobId && job.status === "cancelled" && run.status !== "cancelled") {
      run.status = "cancelled";
      run.cancelFrame?.();
      this.publish(run);
    }
  }

  private publish(run: ActiveRun): void {
    if (this.run !== run) return;
    this.frames.emit(run.projector.frame(run.status, this.speed));
    if (this.logs.current !== run.projector.log) this.logs.emit(run.projector.log);
  }

  private fail(run: ActiveRun, err: unknown): void {
    if (this.run !== run) return;
    run.status = "failed";
    run.cancelFrame?.();
    run.cancelFrame = null;
    const message = err instanceof Error ? err.message : String(err);
    run.projector.note("error", message);
    if (err instanceof ServerError) {
      for (const issue of err.issues.slice(0, 20))
        run.projector.note("error", issue.message, issue.objectId ?? null);
    }
    this.publish(run);
  }
}

/* ------------------------------------------------------------------ */

interface IssueContext {
  readonly blockOf: ReadonlyMap<string, string>;
  readonly objects: ReturnType<typeof objectsById>;
}

function issueContext(files: ServerFiles): IssueContext {
  const blockOf = new Map<string, string>();
  for (const [queue, proc] of embeddedQueues(files)) blockOf.set(queue, proc);
  return { blockOf, objects: objectsById(files.project) };
}

function toProblem(issue: ValidationIssue, index: number, ctx: IssueContext): Problem {
  const modelId = issue.objectId;
  const block = modelId === undefined ? null : (ctx.blockOf.get(modelId) ?? modelId);
  const object = modelId === undefined ? undefined : ctx.objects.get(modelId);
  const key = object
    ? issue.path?.find((p): p is string => typeof p === "string" && p in object && p !== "id")
    : undefined;
  const field =
    object && key !== undefined && block === modelId ? uiField(object.kind, key) : undefined;
  return {
    id: `${issue.code}:${modelId ?? ""}:${index}`,
    severity: issue.severity,
    object: block === null ? null : objectId(block),
    ...(field === undefined ? {} : { field }),
    message: issue.message,
  };
}

function mappingProblem(p: MappingProblem, index: number): Problem {
  return {
    id: `mapping:${p.object ?? ""}:${index}`,
    severity: "error",
    object: p.object === null ? null : objectId(p.object),
    message: p.message,
  };
}
