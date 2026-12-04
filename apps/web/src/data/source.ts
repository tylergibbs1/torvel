import type { ViewCaptureRequest, ViewCaptureResult } from "@torvel/commands/wire";
import type { RunHistory } from "@torvel/contracts";
import type { AgentClient } from "./agent-clients.ts";
import type { AnalysisAccess } from "./analysis.ts";
import type { DynamicsAccess } from "./dynamics.ts";
import { FrameHistoryRecorder } from "./history/frame-recorder.ts";
import { HistoryFeed, type HistoryView, type HistoryWindow } from "./history/history-feed.ts";
import { MockSim, SPEED_FACTOR, VIRTUAL_SECONDS_PER_FRAME } from "./mock/mock-sim.ts";
import { mockResults } from "./mock/results.ts";
import { mulberry32 } from "./mock/rng.ts";
import { sampleDocument, sampleExperiment, sampleProject } from "./mock/sample-line.ts";
import { type MovementRunOptions, movementInput } from "./movement-input.ts";
import { parameterValue as editorParameterValue } from "./parameter-value.ts";
import { resolveSourceChoice, type SourceChoice } from "./server/connection.ts";
import { emptyCounts, settingsOfDefinition } from "./server/experiments.ts";
import type { MovementRun, SampleName } from "./server/protocol.ts";
import { sourceFor } from "./server/select.ts";
import { RunFrameStream } from "./share-frame.ts";
import { isEndedStatus, isLiveStatus, isRecordedStatus } from "./status-sets.ts";
import type {
  AgentActivity,
  DiffRow,
  ExperimentCounts,
  ExperimentDefinition,
  ExperimentProgress,
  ExperimentResults,
  LogEntry,
  McpScope,
  ModelDocument,
  Problem,
  ProjectSummary,
  RunFrame,
  RunSpeed,
  RunStatus,
} from "./types.ts";
import { validateDocument } from "./validate.ts";
import type { ViewerAccess, ViewerRules } from "./viewer.ts";

/**
 * The only door between the workspace and the outside world. Everything the UI reads or
 * asks for goes through this interface; the mock below will be replaced by a client for
 * apps/server (HTTP + WebSocket) without touching components.
 */
export type Unsubscribe = () => void;

/** A new revision of the open model, from this editor's own write or from someone else. */
export interface RevisionChange {
  /** The model's revision after the change. */
  readonly revision: number;
  /** Who made it, e.g. "gui", "cli", "mcp:claude"; "server" when only a resync noticed it. */
  readonly actor: string;
  /** The command that made it, e.g. "model.apply". */
  readonly command: string;
  /** True when this editor's own save or sync caused it. */
  readonly own: boolean;
}

export interface RunOptions {
  scenario: string;
  horizonSeconds: number;
  seed: number;
}

export type { MovementRunOptions } from "./movement-input.ts";

/**
 * What a save did. `savedTo` is the folder written, or null when the project has none yet (a
 * bundled sample, a new project, the offline demo): the server has the edits, but nothing on disk
 * does, so the editor must not call the project saved.
 */
export interface SaveResult {
  readonly revision: number;
  readonly savedTo: string | null;
}

/**
 * How the open project may be used: edited, or viewed (opened read-only from its folder, so runs
 * and inspection work and every edit is off). A viewed project always has its folder.
 */
export type ProjectAccess =
  | { readonly kind: "edit" }
  | { readonly kind: "view"; readonly dir: string };

export const EDIT_ACCESS: ProjectAccess = { kind: "edit" };

export interface LoadedProject {
  readonly project: ProjectSummary;
  readonly document: ModelDocument;
  readonly access: ProjectAccess;
  /** The document differs from its folder (a recovery copy was opened): it starts unsaved. */
  readonly unsaved: boolean;
}

export interface WorkspaceSource {
  /** Project metadata and the editable model document of the open project. */
  loadProject(): Promise<LoadedProject>;
  /** Persists the document (to `options.dir` when given, else where it lives). */
  save(
    document: ModelDocument,
    expectedRevision: number,
    options?: { readonly dir?: string },
  ): Promise<SaveResult>;
  /**
   * Hands unsaved edits to the server without saving them, so its autosave keeps a recovery copy
   * (projects with a folder) until the project is next opened. For "Don't save" on close.
   */
  keepRecoveryCopy(document: ModelDocument): Promise<void>;
  /** The folder the project is saved in; null when it has none (or works offline). */
  location(): string | null;
  validate(document: ModelDocument): Promise<readonly Problem[]>;
  /** Every new model revision, as it happens (no replay on subscribe). */
  subscribeRevision(listener: (change: RevisionChange) => void): Unsubscribe;

  /** Starts a run on an immutable snapshot of the document. Replaces any previous run. */
  startRun(snapshot: ModelDocument, options: RunOptions): void;
  /**
   * Runs the pedestrians and traffic the document draws (movement.run) for playback:
   * results with keyframed positions every `sampleMs`.
   */
  runMovement(snapshot: ModelDocument, options: MovementRunOptions): Promise<MovementRun>;
  pauseRun(): void;
  resumeRun(): void;
  /** Advances to the next event; pauses first if running. */
  stepRun(): void;
  stopRun(): void;
  /**
   * Moves the playback to `timeSeconds` of model time and pauses there. An
   * earlier time replays the run from the start with the same seed, so the
   * model is exactly as it was at that time.
   */
  seekRun(timeSeconds: number): void;
  setRunSpeed(speed: RunSpeed): void;
  /** Throttled run frames (about one per animation frame while running). */
  subscribeRun(listener: (frame: RunFrame | null) => void): Unsubscribe;
  /** The current run's recorded state history, growing as the run goes (null history: no run). */
  subscribeHistory(listener: (view: HistoryView) => void): Unsubscribe;
  /** One window of the current run's history, coarsened to `maxSegments`; null with no run. */
  fetchHistory(window: HistoryWindow): Promise<RunHistory | null>;
  /** Event log of the current run, newest last, bounded. */
  subscribeLog(listener: (entries: readonly LogEntry[]) => void): Unsubscribe;

  getExperiment(): Promise<ExperimentDefinition>;
  /**
   * Runs `definition` on `snapshot`, the editor's current document (unsaved edits
   * included), never on the last saved file. Its results arrive on `subscribeResults`.
   */
  runExperiment(definition: ExperimentDefinition, snapshot: ModelDocument): void;
  cancelExperiment(): void;
  subscribeExperiment(listener: (progress: ExperimentProgress) => void): Unsubscribe;
  /** Results of the latest finished experiment; null until one has run. */
  subscribeResults(listener: (results: ExperimentResults | null) => void): Unsubscribe;
  /**
   * Identifies the model `document` describes, comparable with `ResultsProvenance.modelHash`.
   * Null when it cannot be known (edits the server has not seen yet), which never matches.
   */
  modelHash(document: ModelDocument): string | null;
  /**
   * The value `parameter` of `object` has in `document` (the model as edited now), formatted like
   * a scenario override's value. Null when the document has no such object or parameter.
   */
  parameterValue(document: ModelDocument, object: string, parameter: string): string | null;

  getAgentActivity(): Promise<readonly AgentActivity[]>;
  /**
   * The link to the local server, now and on every change. "local" when the app runs on its
   * built-in sample without a server, so there is nothing to show.
   */
  subscribeConnection(listener: (state: ServerConnection) => void): Unsubscribe;
  /** Tries to reach the server now instead of at the next retry (the Retry on "Offline"). */
  reconnect(): void;
  /** Live model sharing with agents and other tools; null when working offline. */
  readonly collaboration: Collaboration | null;
  /** Agent tokens, approvals and undo; null when working offline. */
  readonly agents: AgentAccess | null;
  /** Printable reports rendered by the server; null when working offline, with no server to ask. */
  readonly reports: Reports | null;
  /** Opening other projects and the recent list; null offline, with no server to open them. */
  readonly projects: Projects | null;
  /** The project's system dynamics and agent parts; null offline, where only the process model exists. */
  readonly dynamics: DynamicsAccess | null;
  /** A viewer's what-if changes; null offline, where there is no read-only project. */
  readonly viewer: ViewerAccess | null;
  /** Which parameters a viewer may change; null offline, where nobody opens it read-only. */
  readonly viewerRules: ViewerRules | null;
  /** Floor plans kept in the project's assets; null offline, with no project folder. */
  readonly floorPlans: FloorPlans | null;
  /** Stored runs, their datasets and the project's dashboards; null offline, with no runs. */
  readonly analysis: AnalysisAccess | null;
}

/** Floor-plan files (images and PDFs) in the saved project's `assets/underlays/`. */
export interface FloorPlans {
  /** Keeps a picked file for `level` (null: the ground floor); returns its asset path. */
  store(level: string | null, name: string, base64: string): Promise<string>;
  /** A kept plan's bytes and media type. */
  image(asset: string): Promise<{ readonly mediaType: string; readonly base64: string }>;
}

/** What replaces the open project: a blank one, a folder on the server's disk, or a sample copy. */
export type OpenTarget =
  | { readonly kind: "new"; readonly name: string }
  | {
      readonly kind: "folder";
      readonly path: string;
      readonly recover?: boolean;
      /** Opens it in viewer mode: runs and inspection only. */
      readonly readOnly?: boolean;
    }
  | { readonly kind: "sample"; readonly name: SampleName };

export interface OpenedProject {
  readonly dir: string | null;
  /** A crash-recovery copy newer than the saved project; open it with `recover: true`. */
  readonly recoveryAvailable: { readonly savedAt: string } | null;
}

export interface RecentProject {
  readonly path: string;
  readonly name: string;
  /** False when the folder is gone: listed, but it cannot be opened. */
  readonly exists: boolean;
}

export interface Projects {
  /**
   * Replaces the open project, discarding unsaved edits: callers ask the user first (the
   * unsaved-changes guard, `project-switch.ts`), never this. The editor's state belongs to the
   * project it replaced, so the caller reloads the workspace afterwards.
   */
  open(target: OpenTarget): Promise<OpenedProject>;
  recent(): Promise<readonly RecentProject[]>;
}

export interface Reports {
  /**
   * The self-contained HTML report (inputs, uncertainty, verdict, limitations, provenance) of
   * `results`, which must have come from this source's `subscribeResults`.
   */
  printable(results: ExperimentResults): Promise<string>;
}

/** The server's model as the editor should show it, with what others changed since it last synced. */
export interface RemoteModel {
  readonly project: ProjectSummary;
  readonly document: ModelDocument;
  readonly changes: readonly RemoteChange[];
}

export interface RemoteChange {
  readonly revision: number;
  readonly actor: string;
  readonly command: string;
  readonly diff: readonly DiffRow[];
}

/** Keeping the editor and the server's shared model in step when others edit it. */
export interface Collaboration {
  /** Whether `document` holds edits the server has not seen. */
  hasLocalEdits(document: ModelDocument): boolean;
  /** The server's current model, with every change by others since the editor last synced. */
  remote(): Promise<RemoteModel>;
  /**
   * Fetches the server's model without moving the editor's base. `commit` makes it the base: call
   * it in the same tick as the editor adopts the model, and not at all if the editor changed
   * meanwhile, so a later sync never diffs the user's document against a base it never showed.
   */
  follow(): Promise<{ readonly model: RemoteModel; commit(): void }>;
  /** Makes the server's model the editor's new base, dropping local edits. */
  takeTheirs(): Promise<RemoteModel>;
  /** Re-applies the editor's own edits on top of the server's model (mine win on the same field). */
  keepMine(document: ModelDocument): Promise<RemoteModel>;
}

/** What agents read with workspace.get (the wire schema in @torvel/commands/wire). */
export interface PublishedWorkspace {
  readonly view: "process" | "layout" | "3d" | "dynamics" | "experiments" | "results";
  readonly selection: readonly string[];
  readonly panels: readonly string[];
  readonly scenario: string;
  readonly run: {
    readonly status: "none" | RunStatus;
    readonly time: number | null;
  };
}

export interface AgentToken {
  readonly name: string;
  readonly granted: readonly McpScope[];
  readonly requireApproval: readonly McpScope[];
  readonly createdAt: string;
}

export type ServerConnection = "local" | "connected" | "reconnecting" | "offline";

/** What the GUI can do about agents. */
export interface AgentAccess {
  /** Activity newest first, including approvals waiting for the user. */
  subscribeActivity(listener: (activity: readonly AgentActivity[]) => void): Unsubscribe;
  accept(approvalId: string): Promise<void>;
  reject(approvalId: string): Promise<void>;
  /** Decides several approvals behind one presence prompt ("Accept all" / "Reject all"). */
  decide(approvalIds: readonly string[], decision: "accept" | "reject"): Promise<void>;
  /**
   * How privileged actions are confirmed: `desktop` asks the OS (Touch ID, Windows Hello),
   * `browser` cannot, so an agent controlling the browser could approve its own changes.
   */
  readonly presence: { readonly kind: "desktop" | "browser" };
  /** Asks the user to confirm in person (desktop) before revealing a secret; throws when cancelled. */
  confirmPresence(request: { readonly action: "agent.copy_token" }): Promise<void>;
  /** Reverts the transaction that produced `revision`, keeping later changes. */
  revert(revision: number): Promise<void>;
  subscribeTokens(listener: (tokens: readonly AgentToken[]) => void): Unsubscribe;
  /** Issues a token; the secret is returned once and never stored by the GUI. */
  createToken(
    name: string,
    scopes: readonly McpScope[],
    requireApproval: readonly McpScope[],
  ): Promise<{ token: string; agent: AgentToken }>;
  revokeToken(name: string): Promise<void>;
  /** Tells agents what the user is looking at (workspace.get); latest wins, failures are dropped. */
  publishWorkspace(state: PublishedWorkspace): void;
  /**
   * Answers agents' view.capture with `render`, which draws the open tab from the app's own
   * canvas (never the screen). Returns a function that stops answering.
   */
  serveViewCaptures(
    render: (request: ViewCaptureRequest) => Promise<ViewCaptureResult>,
  ): Unsubscribe;
  /**
   * The shell command that connects an agent with `token`: the MCP server command itself, or,
   * for a known `client`, the one-time `torvel mcp setup` that writes it into that client's config.
   */
  connectCommand(token: string, client?: AgentClient): string;
}

/* ------------------------------------------------------------------ */

class Emitter<T> {
  private readonly listeners = new Set<(value: T) => void>();
  private last: T;
  constructor(initial: T) {
    this.last = initial;
  }
  subscribe(listener: (value: T) => void): Unsubscribe {
    this.listeners.add(listener);
    listener(this.last);
    return () => this.listeners.delete(listener);
  }
  get current(): T {
    return this.last;
  }
  emit(value: T) {
    this.last = value;
    for (const l of this.listeners) l(value);
  }
}

/** Replications the sample's experiments run at once. */
const MOCK_WORKERS = 6;

export function createMockSource(): WorkspaceSource {
  let revision = sampleProject.revision;
  let sim: MockSim | null = null;
  let speed: RunSpeed = 100;
  let raf = 0;
  let lastTs = 0;
  let lastLogSeq = -1;
  let started: { snapshot: ModelDocument; options: RunOptions } | null = null;
  let recorder: FrameHistoryRecorder | null = null;
  const history = new HistoryFeed();
  const frames = new RunFrameStream();
  const logs = new Emitter<readonly LogEntry[]>([]);
  const experiment = new Emitter<ExperimentProgress>({ status: "idle" });
  const results = new Emitter<ExperimentResults | null>(null);
  const revisions = new Set<(change: RevisionChange) => void>();
  let expTimer = 0;

  const publish = () => {
    if (!sim) return;
    const frame = sim.frame();
    frames.emit(frame);
    const chunk = recorder?.record(frame);
    if (chunk) history.apply(chunk);
    const newest = sim.log[sim.log.length - 1];
    if (newest && newest.seq !== lastLogSeq) {
      lastLogSeq = newest.seq;
      logs.emit([...sim.log]);
    }
  };

  const loop = (ts: number) => {
    if (sim?.status !== "running") return;
    const dtReal = Math.min(0.1, (ts - (lastTs || ts)) / 1000);
    lastTs = ts;
    sim.advance(speed === "virtual" ? VIRTUAL_SECONDS_PER_FRAME : dtReal * SPEED_FACTOR[speed]);
    publish();
    if (sim.status === "running") raf = requestAnimationFrame(loop);
  };

  const startLoop = () => {
    cancelAnimationFrame(raf);
    lastTs = 0;
    raf = requestAnimationFrame(loop);
  };

  return {
    async loadProject() {
      return {
        project: { ...sampleProject, revision },
        document: sampleDocument(),
        access: EDIT_ACCESS,
        unsaved: false,
      };
    },
    async save(_document, expectedRevision) {
      if (expectedRevision !== revision)
        throw new Error(`Revision conflict: expected ${expectedRevision}, server has ${revision}`);
      revision += 1;
      const change: RevisionChange = { revision, actor: "gui", command: "project.save", own: true };
      for (const l of revisions) l(change);
      // The offline demo has no disk: nothing is written, so the edits stay unsaved.
      return { revision, savedTo: null };
    },
    async keepRecoveryCopy() {},
    async validate(document) {
      return validateDocument(document);
    },
    subscribeRevision(listener) {
      revisions.add(listener);
      return () => revisions.delete(listener);
    },

    async runMovement(snapshot, options) {
      const { runDrawnMovement } = await import("@torvel/commands/movement-run");
      return runDrawnMovement(snapshot.movement, movementInput(options));
    },
    startRun(snapshot, options) {
      started = { snapshot, options };
      recorder = new FrameHistoryRecorder(snapshot);
      history.clear();
      sim = new MockSim(snapshot, { seed: options.seed, horizonSeconds: options.horizonSeconds });
      sim.speed = speed;
      sim.status = "running";
      lastLogSeq = -1;
      logs.emit([]);
      publish();
      startLoop();
    },
    pauseRun() {
      if (sim?.status !== "running") return;
      sim.status = "paused";
      cancelAnimationFrame(raf);
      publish();
    },
    resumeRun() {
      if (sim?.status !== "paused") return;
      sim.status = "running";
      publish();
      startLoop();
    },
    stepRun() {
      if (!sim || isEndedStatus(sim.status)) return;
      cancelAnimationFrame(raf);
      sim.status = "paused";
      sim.stepEvent();
      publish();
    },
    stopRun() {
      // Like the server: the last frame stays, as "Stopped", until the next Run.
      if (!sim || !isLiveStatus(sim.status) || !isRecordedStatus(sim.status)) return;
      cancelAnimationFrame(raf);
      sim.status = "cancelled";
      publish();
    },
    seekRun(timeSeconds) {
      if (!sim || !started || sim.status === "cancelled") return;
      cancelAnimationFrame(raf);
      if (timeSeconds < sim.time) {
        const { snapshot, options } = started;
        sim = new MockSim(snapshot, { seed: options.seed, horizonSeconds: options.horizonSeconds });
        sim.speed = speed;
      }
      sim.advance(timeSeconds - sim.time);
      if (sim.status !== "completed") sim.status = "paused";
      publish();
    },
    setRunSpeed(next) {
      speed = next;
      if (sim) {
        sim.speed = next;
        publish();
      }
    },
    subscribeRun: (l) => frames.subscribe(l),
    subscribeLog: (l) => logs.subscribe(l),
    subscribeHistory: (l) => history.subscribe(l),
    // The sample records at frame resolution and keeps all of it: every window is the whole run.
    fetchHistory: async (): Promise<RunHistory | null> => history.snapshot(),

    async getExperiment() {
      return sampleExperiment;
    },
    runExperiment(def, snapshot) {
      window.clearInterval(expTimer);
      const modelHash = mockModelHash(snapshot);
      const startedAt = Date.now();
      const settings = settingsOfDefinition(def);
      const rng = mulberry32(def.baseSeed);
      const total = emptyCounts(def).total;
      /** Replications' worth of work done; each tick every worker gets a little further. */
      let work = 0;
      experiment.emit({
        status: "running",
        startedAt,
        settings,
        workers: MOCK_WORKERS,
        ...emptyCounts(def),
      });
      expTimer = window.setInterval(() => {
        work = Math.min(total, work + MOCK_WORKERS * (0.06 + rng() * 0.08));
        const counts = sampleCounts(def, Math.floor(work));
        if (counts.completed < total) {
          experiment.emit({
            status: "running",
            startedAt,
            settings,
            workers: MOCK_WORKERS,
            ...counts,
          });
          return;
        }
        window.clearInterval(expTimer);
        results.emit({ ...mockResults(def), provenance: { revision, modelHash } });
        experiment.emit({
          status: "completed",
          startedAt,
          settings,
          finishedAt: Date.now(),
          ...counts,
        });
      }, 120);
    },
    cancelExperiment() {
      window.clearInterval(expTimer);
      const shown = experiment.current;
      if (shown.status !== "running") return;
      const { arms, completed, total, startedAt, settings } = shown;
      experiment.emit({
        status: "cancelled",
        partialResults: false,
        startedAt,
        settings,
        finishedAt: Date.now(),
        arms,
        completed,
        total,
      });
    },
    subscribeExperiment: (l) => experiment.subscribe(l),
    subscribeResults: (l) => results.subscribe(l),
    location: () => null,
    modelHash: mockModelHash,
    parameterValue: editorParameterValue,

    // The sample has no agents: showing invented activity would read as real history.
    async getAgentActivity() {
      return [];
    },
    subscribeConnection(listener) {
      listener("local");
      return () => {};
    },
    // The sample has no server to reach.
    reconnect() {},
    collaboration: null,
    agents: null,
    // Reports are rendered by the local server, which the offline sample does not run.
    reports: null,
    projects: null,
    dynamics: null,
    viewer: null,
    viewerRules: null,
    floorPlans: null,
    // The offline sample makes no batch runs, so there is nothing for a dashboard to draw.
    analysis: null,
  };
}

/** A stand-in model identity for the offline sample (FNV-1a of the document's blocks and wiring). */
function mockModelHash(doc: ModelDocument): string {
  const text = JSON.stringify([doc.blocks, doc.connections]);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16);
}

/** Where this window's workspace comes from: a server, the sample, or a server it cannot use. */
export const sourceChoice: SourceChoice =
  typeof window === "undefined"
    ? { kind: "sample", why: "no-server" }
    : resolveSourceChoice(window);

/** apps/server when the window names one (desktop bridge or `?server=…&token=…`), else the sample. */
export const source: WorkspaceSource = sourceFor(sourceChoice, createMockSource);

/**
 * The sample's progress: like the server, it runs each replication in every arm before the
 * next, so finished replications are spread evenly across arms.
 */
function sampleCounts(def: ExperimentDefinition, completed: number): ExperimentCounts {
  const base = emptyCounts(def);
  const n = base.arms.length;
  const arms = base.arms.map((a, i) => ({
    ...a,
    done: Math.min(a.total, Math.floor(completed / n) + (i < completed % n ? 1 : 0)),
  }));
  return { arms, completed: arms.reduce((x, a) => x + a.done, 0), total: base.total };
}
