import { MockSim, SPEED_FACTOR, VIRTUAL_SECONDS_PER_FRAME } from "./mock/mock-sim.ts";
import { mockResults } from "./mock/results.ts";
import { mulberry32 } from "./mock/rng.ts";
import {
  sampleAgentActivity,
  sampleDocument,
  sampleExperiment,
  sampleProject,
} from "./mock/sample-line.ts";
import { parameterValue as editorParameterValue } from "./parameter-value.ts";
import { preferServer } from "./server/select.ts";
import { RunFrameStream } from "./share-frame.ts";
import type {
  AgentActivity,
  DiffRow,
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
} from "./types.ts";
import { validateDocument } from "./validate.ts";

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

export interface WorkspaceSource {
  /** Project metadata and the editable model document of the open project. */
  loadProject(): Promise<{ project: ProjectSummary; document: ModelDocument }>;
  /** Persists the document (to `options.dir` when given, else where it lives); resolves with the new revision. */
  save(
    document: ModelDocument,
    expectedRevision: number,
    options?: { readonly dir?: string },
  ): Promise<{ revision: number }>;
  /** The folder the project is saved in; null when it has none (or works offline). */
  location(): string | null;
  validate(document: ModelDocument): Promise<readonly Problem[]>;
  /** Every new model revision, as it happens (no replay on subscribe). */
  subscribeRevision(listener: (change: RevisionChange) => void): Unsubscribe;

  /** Starts a run on an immutable snapshot of the document. Replaces any previous run. */
  startRun(snapshot: ModelDocument, options: RunOptions): void;
  pauseRun(): void;
  resumeRun(): void;
  /** Advances to the next event; pauses first if running. */
  stepRun(): void;
  stopRun(): void;
  setRunSpeed(speed: RunSpeed): void;
  /** Throttled run frames (about one per animation frame while running). */
  subscribeRun(listener: (frame: RunFrame | null) => void): Unsubscribe;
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
  /** Live model sharing with agents and other tools; null when working offline. */
  readonly collaboration: Collaboration | null;
  /** Agent tokens, approvals and undo; null when working offline. */
  readonly agents: AgentAccess | null;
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
  /** Makes the server's model the editor's new base, dropping local edits. */
  takeTheirs(): Promise<RemoteModel>;
  /** Re-applies the editor's own edits on top of the server's model (mine win on the same field). */
  keepMine(document: ModelDocument): Promise<RemoteModel>;
}

export interface AgentToken {
  readonly name: string;
  readonly granted: readonly McpScope[];
  readonly requireApproval: readonly McpScope[];
  readonly createdAt: string;
}

/** What the GUI can do about agents. */
export interface AgentAccess {
  /** Activity newest first, including approvals waiting for the user. */
  subscribeActivity(listener: (activity: readonly AgentActivity[]) => void): Unsubscribe;
  accept(approvalId: string): Promise<void>;
  reject(approvalId: string): Promise<void>;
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
  /** The shell command an agent runs to connect with `token`. */
  connectCommand(token: string): string;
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
  emit(value: T) {
    this.last = value;
    for (const l of this.listeners) l(value);
  }
}

export function createMockSource(): WorkspaceSource {
  let revision = sampleProject.revision;
  let sim: MockSim | null = null;
  let speed: RunSpeed = 100;
  let raf = 0;
  let lastTs = 0;
  let lastLogSeq = -1;
  const frames = new RunFrameStream();
  const logs = new Emitter<readonly LogEntry[]>([]);
  const experiment = new Emitter<ExperimentProgress>({ status: "idle", replications: [] });
  const results = new Emitter<ExperimentResults | null>(null);
  const revisions = new Set<(change: RevisionChange) => void>();
  let expTimer = 0;

  const publish = () => {
    if (!sim) return;
    frames.emit(sim.frame());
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
      return { project: { ...sampleProject, revision }, document: sampleDocument() };
    },
    async save(_document, expectedRevision) {
      if (expectedRevision !== revision)
        throw new Error(`Revision conflict: expected ${expectedRevision}, server has ${revision}`);
      revision += 1;
      const change: RevisionChange = { revision, actor: "gui", command: "project.save", own: true };
      for (const l of revisions) l(change);
      return { revision };
    },
    async validate(document) {
      return validateDocument(document);
    },
    subscribeRevision(listener) {
      revisions.add(listener);
      return () => revisions.delete(listener);
    },

    startRun(snapshot, options) {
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
      if (!sim || sim.status === "completed" || sim.status === "cancelled") return;
      cancelAnimationFrame(raf);
      sim.status = "paused";
      sim.stepEvent();
      publish();
    },
    stopRun() {
      cancelAnimationFrame(raf);
      sim = null;
      frames.emit(null);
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

    async getExperiment() {
      return sampleExperiment;
    },
    runExperiment(def, snapshot) {
      window.clearInterval(expTimer);
      const modelHash = mockModelHash(snapshot);
      const scenarios = [def.baseline, ...def.candidates];
      const reps = scenarios.flatMap((scenario) =>
        Array.from({ length: def.replications }, (_, replication) => ({
          scenario,
          replication,
          progress: 0,
          status: "queued" as const,
        })),
      );
      const workers = 6;
      const rng = mulberry32(def.baseSeed);
      let state: ExperimentProgress = { status: "running", replications: reps };
      experiment.emit(state);
      expTimer = window.setInterval(() => {
        let running = 0;
        const next = state.replications.map((r) => {
          if (r.status === "done") return r;
          if (r.status === "running" || running < workers) {
            running += 1;
            const progress = Math.min(1, r.progress + 0.06 + rng() * 0.08);
            return {
              ...r,
              progress,
              status: progress >= 1 ? ("done" as const) : ("running" as const),
            };
          }
          return r;
        });
        const done = next.every((r) => r.status === "done");
        state = { status: done ? "completed" : "running", replications: next };
        experiment.emit(state);
        if (done) {
          window.clearInterval(expTimer);
          results.emit({ ...mockResults(def), provenance: { revision, modelHash } });
        }
      }, 120);
    },
    cancelExperiment() {
      window.clearInterval(expTimer);
      experiment.emit({ status: "cancelled", replications: [] });
    },
    subscribeExperiment: (l) => experiment.subscribe(l),
    subscribeResults: (l) => results.subscribe(l),
    location: () => null,
    modelHash: mockModelHash,
    parameterValue: editorParameterValue,

    async getAgentActivity() {
      return sampleAgentActivity;
    },
    collaboration: null,
    agents: null,
  };
}

/** A stand-in model identity for the offline sample (FNV-1a of the document's blocks and wiring). */
function mockModelHash(doc: ModelDocument): string {
  const text = JSON.stringify([doc.blocks, doc.connections]);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16);
}

/** apps/server when the desktop bridge or `?server=…&token=…` names one; otherwise the mock. */
export const source: WorkspaceSource = preferServer(createMockSource);
