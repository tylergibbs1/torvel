import type { RunHistory, ValidationIssue } from "@torvel/contracts";
import type { AnalysisAccess } from "../analysis.ts";
import type { DynamicsAccess } from "../dynamics.ts";
import { HistoryFeed, type HistoryView, type HistoryWindow } from "../history/history-feed.ts";
import { issueText, type ModelNames, modelNames, NO_NAMES } from "../human-text.ts";
import { mergeMotion, motionFeed, resetMotion } from "../motion-feed.ts";
import { type MovementRunOptions, movementInput } from "../movement-input.ts";
import { parameterValue as editorParameterValue } from "../parameter-value.ts";
import { hostPresence, type Presence } from "../presence.ts";
import { RunFrameStream } from "../share-frame.ts";
import type {
  Collaboration,
  FloorPlans,
  LoadedProject,
  Projects,
  RemoteChange,
  RemoteModel,
  Reports,
  RevisionChange,
  RunOptions,
  SaveResult,
  ServerConnection,
  Unsubscribe,
  WorkspaceSource,
} from "../source.ts";
import {
  experimentInFlight,
  isEndedStatus,
  isLiveStatus,
  isSeekableStatus,
} from "../status-sets.ts";
import type {
  AgentActivity,
  ExperimentCounts,
  ExperimentDefinition,
  ExperimentProgress,
  ExperimentResults,
  LogEntry,
  ModelDocument,
  Problem,
  RunFrame,
  RunOutcome,
  RunSettings,
  RunSpeed,
} from "../types.ts";
import { objectId } from "../types.ts";
import { validateDocument } from "../validate.ts";
import type { ViewerAccess, ViewerRules } from "../viewer.ts";
import { diffRows } from "./activity.ts";
import { type Advance, type AdvanceEvent, nextAdvance, sent, WAITING } from "./advance-machine.ts";
import { ServerAgentAccess } from "./agent-access.ts";
import { serverAnalysis } from "./analysis-access.ts";
import { type ConnectionState, type ServerClient, ServerError } from "./client.ts";
import { Latest } from "./emitter.ts";
import {
  armsOfJob,
  countsFromJob,
  defaultExperiment,
  type ExperimentArms,
  emptyCounts,
  settingsOfDefinition,
  settingsOfJob,
  toExperimentResults,
  toServerDefinition,
} from "./experiments.ts";
import { embeddedQueues, objectsById, type ServerFiles, uiField } from "./mapping/shared.ts";
import { filesToDocument, parameterText, projectSummary } from "./mapping/to-document.ts";
import { diffToOps } from "./mapping/to-ops.ts";
import { documentToFiles, type MappingProblem } from "./mapping/to-project.ts";
import type { CommandInputs, CommandOutput, MovementRun, SampleName } from "./protocol.ts";
import { runFailure } from "./run-failure.ts";
import { RunProjector } from "./run-projector.ts";

/** Schedules `cb` before the next paint; returns a cancel function. */
export type FrameScheduler = (cb: (timestamp: number) => void) => () => void;

const animationFrames: FrameScheduler = (cb) => {
  const id = requestAnimationFrame(cb);
  return () => cancelAnimationFrame(id);
};

export interface ServerSourceOptions {
  /** Sample opened when the server has no project yet. */
  readonly sample?: SampleName;
  readonly scheduleFrame?: FrameScheduler;
  /** How long `loadProject` waits for the first connection. */
  readonly connectTimeoutMs?: number;
  /**
   * How long one playback step may take before the run fails with "timeout". Steps answer in
   * milliseconds; a server that holds the socket open but stops answering must not leave the
   * run reading "Running" over a frozen clock.
   */
  readonly runCallTimeoutMs?: number;
  /** How privileged agent actions confirm the user; default: the desktop bridge, else none. */
  readonly presence?: Presence;
}

/** Default for `runCallTimeoutMs`. */
const RUN_CALL_TIMEOUT_MS = 10_000;

/** Model seconds advanced per animation frame at "virtual" speed. */
const VIRTUAL_MS_PER_FRAME = 300_000;
/** Longest wall-clock gap a frame may cover (a background tab must not jump hours). */
const MAX_FRAME_SECONDS = 0.1;

interface ActiveRun {
  readonly token: number;
  jobId: string | null;
  projector: RunProjector;
  state: RunOutcome;
  /** The requests moving the playback: one in flight, one waiting (advance-machine.ts). */
  advance: Advance;
  lastTs: number;
  carryMs: number;
  cancelFrame: (() => void) | null;
}

interface ActiveExperiment {
  readonly jobId: string;
  readonly experimentId: string;
  readonly definition: ExperimentArms;
  /** The project as it was when the experiment started: what its results describe. */
  readonly project: ServerFiles["project"];
  /** Wall-clock start, for elapsed time and the ETA. */
  readonly startedAt: number;
  /** Replications the server runs at once. */
  readonly workers: number;
  /** What it runs with, as its job (or, for the editor's own, the definition sent) says. */
  readonly settings: RunSettings;
  finished: boolean;
}

/**
 * The workspace backed by apps/server. The server owns the model: edits are
 * sent as `model.apply` ops computed against its current files with
 * `expectedRevision`; runs are interactive playbacks advanced once per
 * animation frame; experiments, results and agent activity come from the
 * matching commands and pushed events.
 */
/** A run that can still change: anything before it finished, failed or was stopped. */
const isLive = (s: RunOutcome) => isLiveStatus(s.status);

/** The socket's state as the status strip shows it. */
export function serverConnection(state: ConnectionState): ServerConnection {
  if (state === "open") return "connected";
  return state === "closed" ? "offline" : "reconnecting";
}

export class ServerWorkspaceSource implements WorkspaceSource {
  private readonly client: ServerClient;
  private readonly scheduleFrame: FrameScheduler;
  private readonly sample: SampleName;
  private readonly connectTimeoutMs: number;
  private readonly runCallTimeoutMs: number;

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
  /**
   * Experiments someone else started (an agent over MCP or the CLI), newest status by job. The
   * progress stream follows one experiment at a time: these wait while the editor's own starts
   * or runs, then are followed oldest first.
   */
  private readonly others = new Map<string, ForeignJob>();
  /** Cancel was pressed while the experiment was still starting: stop it once it has a job. */
  private cancelWhenStarted = false;
  private readonly results = new Latest<ExperimentResults | null>(null);
  readonly agents: ServerAgentAccess;
  readonly collaboration: Collaboration;
  readonly analysis: AnalysisAccess;
  /** The experiment each published result came from, so its report can be rendered. */
  private readonly experimentIds = new WeakMap<ExperimentResults, string>();
  readonly reports: Reports = {
    printable: async (results) => {
      const experimentId = this.experimentIds.get(results);
      if (experimentId === undefined)
        throw new ServerError("not_found", "These results did not come from this server");
      const out = await this.client.call("results.export", { experimentId, format: "html" });
      return out.content;
    },
  };

  readonly projects: Projects = {
    open: async (target) => {
      const opened = await this.write(() =>
        target.kind === "new"
          ? this.client.call("project.new", { name: target.name, discardUnsaved: true })
          : target.kind === "sample"
            ? this.client.call("sample.open", { name: target.name, discardUnsaved: true })
            : this.client.call("project.open", {
                path: target.path,
                recover: target.recover ?? false,
                discardUnsaved: true,
                readOnly: target.readOnly ?? false,
              }),
      );
      this.dir = opened.dir;
      return { dir: opened.dir, recoveryAvailable: opened.recoveryAvailable };
    },
    recent: async () => (await this.client.call("project.recent", {})).projects,
  };

  readonly dynamics: DynamicsAccess = {
    get: async () => {
      const out = await this.client.call("dynamics.get", {});
      return { revision: out.revision, document: out.document, issues: out.issues };
    },
    apply: (ops) =>
      this.write(async () => {
        const out = await this.client.call("dynamics.apply", {
          ops,
          expectedRevision: this.serverRevision,
        });
        // Keeps the base revision current for the next edit, as model.apply does.
        await this.refresh();
        return { revision: out.revision, issues: out.issues };
      }),
    revert: (revision) => this.revertTransaction(revision),
    run: () => this.client.call("hybrid.run", { track: true }),
  };

  readonly floorPlans: FloorPlans = {
    store: async (level, name, base64) =>
      (
        await this.client.call("layout.store_underlay", {
          ...(level === null ? {} : { level }),
          name,
          base64,
        })
      ).asset,
    image: (asset) => this.client.call("layout.underlay_image", { asset }),
  };

  readonly viewer: ViewerAccess = {
    parameters: (scenario) => this.client.call("viewer.parameters", { scenario }),
    set: (scenario, values) => this.client.call("viewer.set", { scenario, values }),
    reset: async (scenario) => {
      await this.client.call("viewer.reset", { scenario });
    },
    exportScenario: async (input) => (await this.client.call("viewer.export_scenario", input)).path,
  };

  readonly viewerRules: ViewerRules = {
    project: async () => (await this.client.call("project.get", {})).project,
    allow: (parameter) =>
      this.write(async () => {
        const out = await this.client.call("viewer.allow", {
          parameter,
          expectedRevision: this.serverRevision,
        });
        await this.refresh();
        return out.revision;
      }),
    disallow: (id) =>
      this.write(async () => {
        const out = await this.client.call("viewer.disallow", {
          id,
          expectedRevision: this.serverRevision,
        });
        await this.refresh();
        return out.revision;
      }),
    revert: (revision) => this.revertTransaction(revision),
  };

  /** Reverts one server transaction made outside the document; the revision the revert made. */
  private revertTransaction(revision: number): Promise<number> {
    return this.write(async () => {
      const out = await this.client.call("history.revert", {
        revision,
        expectedRevision: this.serverRevision,
      });
      await this.refresh();
      return out.revision;
    });
  }

  private readonly frames = new RunFrameStream();
  private readonly logs = new Latest<readonly LogEntry[]>([]);
  private readonly history = new HistoryFeed();
  private readonly progress = new Latest<ExperimentProgress>({ status: "idle" });
  private readonly remote = new Latest<string | null>(null);
  private readonly revisions = new Set<(change: RevisionChange) => void>();

  constructor(client: ServerClient, options: ServerSourceOptions = {}) {
    this.client = client;
    this.analysis = serverAnalysis(client, {
      write: (fn) => this.write(fn),
      revision: () => this.serverRevision,
      refresh: async () => {
        await this.refresh();
      },
      revert: (revision) => this.revertTransaction(revision),
    });
    this.scheduleFrame = options.scheduleFrame ?? animationFrames;
    this.sample = options.sample ?? "production-line";
    this.connectTimeoutMs = options.connectTimeoutMs ?? 10_000;
    this.runCallTimeoutMs = options.runCallTimeoutMs ?? RUN_CALL_TIMEOUT_MS;
    this.agents = new ServerAgentAccess(
      client,
      client.url,
      options.presence ?? hostPresence(),
      () => this.names(),
    );
    this.collaboration = {
      hasLocalEdits: (document) => this.localOps(document).length > 0,
      remote: () => this.remoteModel(),
      follow: async () => {
        const files = await this.refresh();
        const model: RemoteModel = {
          project: projectSummary(files.project, this.serverRevision),
          document: filesToDocument(files),
          changes: [],
        };
        return { model, commit: () => this.adopt(files) };
      },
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
          diff: diffRows(e.diff, this.names()),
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
      if (run?.jobId !== e.jobId || !isLive(run.state)) return;
      if (run.projector.accept(e.snapshot, e.epoch)) this.publish(run);
    });
    client.on("run.history", (e) => {
      if (this.run?.jobId === e.jobId) this.history.apply(e.history);
    });
    client.on("job.progress", (e) => this.onJob(e.job));
    client.on("job.finished", (e) => this.onJob(e.job));
    let wasOpen = false;
    client.onState((state) => {
      if (state === "reconnecting") this.connectionLost();
      if (state === "open" && wasOpen) void this.resync();
      if (state === "open") wasOpen = true;
    });
  }

  /** Names of the model as last loaded, for diffs and problems in the user's words. */
  private names(): ModelNames {
    return this.files === null ? NO_NAMES : modelNames(this.files.project.model);
  }

  get connection(): ConnectionState {
    return this.client.state;
  }

  /* ---------------- project ---------------- */

  async loadProject(): Promise<LoadedProject> {
    await this.client.ready(this.connectTimeoutMs);
    const info = await this.client.call("project.info", {});
    if (!info.open) await this.write(() => this.client.call("sample.open", { name: this.sample }));
    const files = await this.refresh();
    this.adopt(files);
    return {
      project: projectSummary(files.project, this.serverRevision),
      document: filesToDocument(files),
      access:
        info.open && info.readOnly && info.dir !== null
          ? { kind: "view", dir: info.dir }
          : { kind: "edit" },
      // Only a folder can differ from what is open; a sample or new project is clean until edited.
      unsaved: info.open && info.dirty && info.dir !== null,
    };
  }

  async save(
    document: ModelDocument,
    expectedRevision: number,
    options: { readonly dir?: string } = {},
  ): Promise<SaveResult> {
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
    let savedTo: string | null = null;
    if (dir !== null) {
      const saved = await this.write(() =>
        this.client.call("project.save", options.dir === undefined ? {} : { path: options.dir }),
      );
      this.dir = saved.dir;
      savedTo = saved.dir;
    }
    this.uiRevision = this.serverRevision;
    return { revision: this.serverRevision, savedTo };
  }

  async keepRecoveryCopy(document: ModelDocument): Promise<void> {
    await this.sync(document);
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

  subscribeConnection(listener: (state: ServerConnection) => void): Unsubscribe {
    listener(serverConnection(this.client.state));
    return this.client.onState((state) => listener(serverConnection(state)));
  }

  reconnect(): void {
    this.client.reconnect();
  }

  /* ---------------- runs ---------------- */

  async runMovement(snapshot: ModelDocument, options: MovementRunOptions): Promise<MovementRun> {
    await this.sync(snapshot);
    return this.client.call("movement.run", movementInput(options));
  }

  startRun(snapshot: ModelDocument, options: RunOptions): void {
    this.endRun();
    this.history.clear();
    const run: ActiveRun = {
      token: ++this.runToken,
      jobId: null,
      projector: new RunProjector(snapshot, new Map()),
      state: { status: "starting" },
      advance: WAITING,
      lastTs: 0,
      carryMs: 0,
      cancelFrame: null,
    };
    this.run = run;
    // Heard at once: the dock reads "Starting" while the model syncs and the job starts.
    this.publish(run);
    void (async () => {
      try {
        await this.sync(snapshot);
        const files = this.files;
        if (files === null) throw new ServerError("no_project", "No project is open");
        run.projector = new RunProjector(snapshot, embeddedQueues(files));
        resetMotion(embeddedQueues(files));
        const started = await this.client.call("simulation.start", {
          mode: "interactive",
          scenario: options.scenario,
          seed: options.seed,
          horizon: { value: options.horizonSeconds, unit: "s" },
          // Playback shows the whole run; warm-up only matters for statistics.
          warmup: { value: 0, unit: "s" },
        });
        if (this.run !== run || !isLive(run.state)) {
          void this.client.call("simulation.cancel", { jobId: started.jobId }).catch(() => {});
          return;
        }
        run.jobId = started.jobId;
        if (run.state.status === "starting") run.state = { status: "running" };
        // The first frame, then whatever was asked for while the job started.
        const first = this.move(run, { type: "started", first: { kind: "seek", toMs: 0 } });
        if (first !== null) await first;
        if (run.state.status === "running") this.loop(run);
      } catch (err) {
        this.fail(run, err);
      }
    })();
  }

  pauseRun(): void {
    const run = this.run;
    if (run?.state.status !== "running") return;
    run.state = { status: "paused" };
    run.cancelFrame?.();
    run.cancelFrame = null;
    this.publish(run);
  }

  resumeRun(): void {
    const run = this.run;
    if (run?.state.status !== "paused") return;
    run.state = { status: "running" };
    this.publish(run);
    if (run.jobId !== null) this.loop(run);
  }

  stepRun(): void {
    const run = this.run;
    if (!run) return;
    const { status } = run.state;
    if (isEndedStatus(status)) return;
    this.pauseRun();
    run.state = { status: "paused" };
    // Sent now, or once the job has started or the call in flight lands.
    this.move(run, { type: "ask", ask: { kind: "step" } });
  }

  /**
   * Stops a live run and keeps its last frame, as "Stopped", until the next Run: the numbers the
   * user stopped on stay readable. A run that already ended is left as it is.
   */
  stopRun(): void {
    const run = this.run;
    if (!run || !isLive(run.state)) return;
    this.cancelJob(run);
    run.state = { status: "cancelled" };
    this.move(run, { type: "end" });
    this.publish(run);
  }

  /** Lets go of the current run without a frame of its own: a new one replaces it. */
  private endRun(): void {
    const run = this.run;
    if (!run) return;
    this.cancelJob(run);
    this.run = null;
  }

  private cancelJob(run: ActiveRun): void {
    run.cancelFrame?.();
    run.cancelFrame = null;
    if (run.jobId !== null && isLive(run.state)) {
      void this.client.call("simulation.cancel", { jobId: run.jobId }).catch(() => {});
    }
  }

  seekRun(timeSeconds: number): void {
    const run = this.run;
    if (!run) return;
    const { status } = run.state;
    // A finished run can still be scrubbed; a stopped or failed one cannot.
    if (isEndedStatus(status) && !isSeekableStatus(status)) return;
    run.cancelFrame?.();
    run.cancelFrame = null;
    run.carryMs = 0;
    run.state = { status: "paused" };
    this.publish(run);
    this.seekTo(run, Math.max(0, Math.round(timeSeconds * 1000)));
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

  subscribeHistory(listener: (view: HistoryView) => void): Unsubscribe {
    return this.history.subscribe(listener);
  }

  async fetchHistory(window: HistoryWindow): Promise<RunHistory | null> {
    const jobId = this.run?.jobId ?? null;
    if (jobId === null) return null;
    return this.client.call("simulation.history", { jobId, ...window });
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
    const startedAt = Date.now();
    const counts = emptyCounts(definition);
    const settings = settingsOfDefinition(definition);
    this.progress.emit({ status: "starting", startedAt, settings, ...counts });
    this.cancelWhenStarted = false;
    void (async () => {
      try {
        // The experiment runs on the editor's model, unsaved edits included.
        await this.sync(snapshot);
        const files = this.files ?? (await this.refresh());
        const started = await this.client.call("experiment.run", {
          definition: toServerDefinition(definition, files.project),
        });
        // Its job's events may have arrived before this reply: they are this experiment's.
        const early = this.others.get(started.jobId);
        this.others.delete(started.jobId);
        this.experiment = {
          jobId: started.jobId,
          experimentId: started.experimentId,
          definition,
          project: files.project,
          startedAt,
          workers: started.workers,
          settings,
          finished: false,
        };
        this.progress.emit({
          status: "running",
          startedAt,
          settings,
          workers: started.workers,
          ...counts,
        });
        if (early !== undefined) this.experimentJob(this.experiment, early);
        if (this.cancelWhenStarted) this.cancelExperiment();
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.progress.emit({
          status: "failed",
          startedAt,
          settings,
          finishedAt: Date.now(),
          message,
          ...counts,
        });
        this.followNext();
      }
    })();
  }

  cancelExperiment(): void {
    if (this.progress.current.status === "starting") {
      this.cancelWhenStarted = true;
      return;
    }
    const exp = this.experiment;
    if (exp === null || exp.finished) return;
    void this.client.call("experiment.cancel", { jobId: exp.jobId }).catch(() => {});
  }

  subscribeExperiment(listener: (progress: ExperimentProgress) => void): Unsubscribe {
    return this.progress.subscribe(listener);
  }

  subscribeResults(listener: (results: ExperimentResults | null) => void): Unsubscribe {
    return this.results.subscribe(listener);
  }

  /** Reads a finished experiment and publishes it with the model and revision it ran on. */
  /** Publishes the experiment's results when at least `minReplications` pair across every arm. */
  private async publishResults(exp: ActiveExperiment, minReplications = 1): Promise<boolean> {
    const out = await this.client.call("results.get", { experimentId: exp.experimentId });
    if (out.kind !== "experiment")
      throw new ServerError("bad_response", "Expected an experiment result");
    const results = toExperimentResults(exp.definition, out.result, exp.project, {
      revision: out.revision,
      modelHash: out.baseModelHash,
    });
    if (results.replications < minReplications) return false;
    this.experimentIds.set(results, exp.experimentId);
    this.results.emit(results);
    return true;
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
      if (this.run !== run || run.state.status !== "running" || run.jobId === null) return;
      run.cancelFrame = this.scheduleFrame(tick);
      const dt = run.lastTs === 0 ? 0 : Math.min(MAX_FRAME_SECONDS, (ts - run.lastTs) / 1000);
      run.lastTs = ts;
      // Time keeps accruing while a request is in flight, so playback holds the chosen speed.
      run.carryMs += this.speed === "virtual" ? VIRTUAL_MS_PER_FRAME : dt * 1000 * this.speed;
      if (run.advance.kind !== "idle") return;
      const byMs = Math.floor(run.carryMs);
      if (byMs < 1) return;
      run.carryMs -= byMs;
      this.move(run, { type: "ask", ask: { kind: "advance", byMs } });
    };
    run.cancelFrame?.();
    run.cancelFrame = this.scheduleFrame(tick);
  }

  /**
   * Feeds `event` to the run's advance machine and sends the request it puts in flight, if any.
   * Returns that request's landing, which never rejects (a failure fails the run).
   */
  private move(run: ActiveRun, event: AdvanceEvent): Promise<void> | null {
    const before = run.advance;
    run.advance = nextAdvance(before, event);
    const ask = sent(before, run.advance);
    const jobId = run.jobId;
    if (ask === null || jobId === null) return null;
    const call =
      ask.kind === "step"
        ? this.client.call("simulation.step", { jobId, count: 1 })
        : ask.kind === "seek"
          ? this.client.call("simulation.advance", { jobId, toMs: ask.toMs })
          : this.client.call("simulation.advance", { jobId, byMs: ask.byMs });
    return this.playback(run, call)
      .catch((err: unknown) => this.fail(run, err))
      .finally(() => {
        if (this.run === run) this.move(run, { type: "landed" });
      });
  }

  private async playback(
    run: ActiveRun,
    call: Promise<CommandOutput<"simulation.advance">>,
  ): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stalled = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new ServerError("timeout", "The local server stopped answering the run")),
        this.runCallTimeoutMs,
      );
    });
    try {
      const out = await Promise.race([call, stalled]);
      // A stopped run keeps the frame it was stopped on; answers still in flight are dropped.
      if (this.run !== run || !isLive(run.state)) return;
      // Motion up to the snapshot first, so the 3D view can place everything the frame shows.
      if (run.jobId !== null && out.snapshot.timeMs >= motionFeed.fromMs) {
        const log = await this.client.call("simulation.motion", {
          jobId: run.jobId,
          fromMs: motionFeed.fromMs,
        });
        if (this.run !== run || !isLive(run.state)) return;
        mergeMotion(log);
      }
      run.projector.accept(out.snapshot, out.epoch);
      // The job says when the playback ended at its horizon; the GUI shows that as completed.
      if (out.job.status === "ended") {
        run.state = { status: "completed" };
        run.cancelFrame?.();
        run.cancelFrame = null;
      }
      this.publish(run);
    } finally {
      clearTimeout(timer);
    }
  }

  private seekTo(run: ActiveRun, toMs: number): void {
    this.move(run, { type: "ask", ask: { kind: "seek", toMs } });
  }

  private onJob(job: CommandOutput<"simulation.status">): void {
    const exp = this.experiment;
    if (exp?.jobId === job.jobId) {
      if (!exp.finished) this.experimentJob(exp, job);
      return;
    }
    if (isForeign(job)) {
      this.others.set(job.jobId, job);
      this.followNext();
      return;
    }
    const run = this.run;
    // The server cancelled our run (another client stopped it): show it stopped, once.
    const cancelledThere = job.status === "cancelled";
    if (run?.jobId === job.jobId && cancelledThere && run.state.status !== "cancelled") {
      run.state = { status: "cancelled" };
      run.cancelFrame?.();
      this.move(run, { type: "end" });
      this.publish(run);
    }
  }

  /** Follows the oldest waiting experiment someone else started, once nothing else is followed. */
  private followNext(): void {
    // One experiment at a time: until the followed one has said how it ended, others wait.
    if (inFlight(this.progress.current)) return;
    const project = this.files?.project;
    const [job] = this.others.values();
    if (job === undefined || project === undefined) return;
    this.others.delete(job.jobId);
    const definition = armsOfJob(job);
    const exp: ActiveExperiment = {
      jobId: job.jobId,
      experimentId: job.experiment.experimentId,
      definition,
      project,
      startedAt: Date.now(),
      workers: job.experiment.workers,
      settings: settingsOfJob(job),
      finished: false,
    };
    this.experiment = exp;
    const counts = countsFromJob(definition, job.progress);
    // Said running first, so an experiment already over when followed still ends once.
    this.progress.emit({
      status: "running",
      startedAt: exp.startedAt,
      settings: exp.settings,
      workers: exp.workers,
      ...counts,
    });
    this.experimentJob(exp, job);
  }

  /** Moves the experiment's progress along with its job; every terminal state is said once. */
  private experimentJob(exp: ActiveExperiment, job: CommandOutput<"simulation.status">): void {
    const counts: ExperimentCounts = countsFromJob(exp.definition, job.progress);
    const { startedAt, workers, settings } = exp;
    const end = () => {
      exp.finished = true;
      return { startedAt, settings, finishedAt: Date.now(), ...counts };
    };
    switch (job.status) {
      case "queued":
      case "running":
        this.progress.emit({ status: "running", startedAt, settings, workers, ...counts });
        return;
      case "cancelled": {
        // Partial statistics replace the last results only when they can say something: at
        // least two replications finished in every scenario, so every interval exists.
        exp.finished = true;
        void this.publishResults(exp, MIN_PARTIAL_REPLICATIONS).then(
          (published) => this.settle({ status: "cancelled", partialResults: published, ...end() }),
          () => this.settle({ status: "cancelled", partialResults: false, ...end() }),
        );
        return;
      }
      case "failed":
        this.settle({
          status: "failed",
          message: job.error?.message ?? "",
          ...end(),
        });
        return;
      case "completed": {
        // "Completed" is announced once the results are in, so Results never shows an older run.
        exp.finished = true;
        this.progress.emit({ status: "summarizing", startedAt, settings, ...counts });
        void this.publishResults(exp).then(
          () => this.settle({ status: "completed", ...end() }),
          (err: unknown) =>
            this.settle({
              status: "failed",
              message: err instanceof Error ? err.message : String(err),
              ...end(),
            }),
        );
        return;
      }
    }
  }

  /** Says how the followed experiment ended, then follows the next one waiting. */
  private settle(end: ExperimentProgress): void {
    this.progress.emit(end);
    this.followNext();
  }

  private publish(run: ActiveRun): void {
    if (this.run !== run) return;
    this.frames.emit(run.projector.frame(run.state, this.speed));
    if (this.logs.current !== run.projector.log) this.logs.emit(run.projector.log);
  }

  /**
   * A dropped connection ends what was live: calls made now would wait for a reconnect that may
   * never come, and a run must not read "Running" beside "Offline". In-flight calls fail the same
   * way, so a blip and a dead server end alike.
   */
  private connectionLost(): void {
    const lost = new ServerError("disconnected", "Connection to the server was lost");
    // Their jobs are announced again once the server is back.
    this.others.clear();
    const run = this.run;
    if (run !== null && isLive(run.state)) this.fail(run, lost);
    const exp = this.experiment;
    const latest = this.progress.current;
    if (exp === null || exp.finished || latest.status === "idle") return;
    exp.finished = true;
    this.progress.emit({
      status: "failed",
      startedAt: exp.startedAt,
      settings: exp.settings,
      finishedAt: Date.now(),
      message: lost.message,
      arms: latest.arms,
      completed: latest.completed,
      total: latest.total,
    });
  }

  private fail(run: ActiveRun, err: unknown): void {
    if (this.run !== run || !isLive(run.state)) return;
    const failure = runFailure(err);
    run.state = { status: "failed", failure };
    this.move(run, { type: "end" });
    run.cancelFrame?.();
    run.cancelFrame = null;
    run.projector.note("error", err instanceof Error ? err.message : String(err));
    if (err instanceof ServerError) {
      for (const issue of err.issues.slice(0, 20))
        run.projector.note("error", issue.message, issue.objectId ?? null);
    }
    this.publish(run);
  }
}

/* ------------------------------------------------------------------ */

/** A job's status, narrowed to an experiment with its facts. */
type ForeignJob = CommandOutput<"simulation.status"> & {
  readonly experiment: NonNullable<CommandOutput<"simulation.status">["experiment"]>;
};

const isForeign = (job: CommandOutput<"simulation.status">): job is ForeignJob =>
  job.kind === "experiment" && job.experiment !== null;

const inFlight = experimentInFlight;

/** Fewest replications per scenario a cancelled experiment needs before its results are shown. */
const MIN_PARTIAL_REPLICATIONS = 2;

interface IssueContext {
  readonly blockOf: ReadonlyMap<string, string>;
  readonly objects: ReturnType<typeof objectsById>;
  readonly names: ModelNames;
}

function issueContext(files: ServerFiles): IssueContext {
  const blockOf = new Map<string, string>();
  for (const [queue, proc] of embeddedQueues(files)) blockOf.set(queue, proc);
  return { blockOf, objects: objectsById(files.project), names: modelNames(files.project.model) };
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
    message: issueText(issue.message, ctx.names),
  };
}

export { issueContext, toProblem as problemFromIssue };

function mappingProblem(p: MappingProblem, index: number): Problem {
  return {
    id: `mapping:${p.object ?? ""}:${index}`,
    severity: "error",
    object: p.object === null ? null : objectId(p.object),
    message: p.message,
  };
}
