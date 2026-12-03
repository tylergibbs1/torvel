import type { BlockState } from "@unbuilt/ui";
import { t } from "../locales/t.ts";
import type { Distribution, TimeUnit } from "./distribution.ts";

/**
 * Workspace view of a project. Kinds mirror `@unbuilt/contracts` (neutral names);
 * the UI shows AnyLogic-familiar labels via BLOCK_LABEL.
 */

declare const objectIdBrand: unique symbol;
export type ObjectId = string & { readonly [objectIdBrand]: true };
export const objectId = (s: string) => s as ObjectId;

export type BlockKind =
  | "source"
  | "sink"
  | "queue"
  | "delay"
  | "processor"
  | "resourcePool"
  | "router"
  | "batch"
  | "split"
  | "transportLink"
  | "storage";

export const BLOCK_KINDS = [
  "source",
  "sink",
  "queue",
  "delay",
  "processor",
  "resourcePool",
  "router",
  "batch",
  "split",
  "transportLink",
  "storage",
] as const satisfies readonly BlockKind[];

export const BLOCK_LABEL: Readonly<Record<BlockKind, string>> = Object.fromEntries(
  BLOCK_KINDS.map((k) => [k, t(`block.${k}`)]),
) as Record<BlockKind, string>;
export const BLOCK_DESCRIPTION: Readonly<Record<BlockKind, string>> = Object.fromEntries(
  BLOCK_KINDS.map((k) => [k, t(`block.${k}.description`)]),
) as Record<BlockKind, string>;

export type Capacity = { kind: "finite"; value: number } | { kind: "unbounded" };

export interface Duration {
  value: number;
  unit: TimeUnit;
}

export type AssumptionStatus = "measured" | "imported" | "estimated" | "unknown";

export interface ResourceNeed {
  pool: ObjectId;
  quantity: number;
}

export interface Downtime {
  mtbf: Duration;
  mttr: Duration;
}

interface BlockBase {
  id: ObjectId;
  name: string;
  /** Assumption status per parameter key (e.g. "duration"). Missing = unknown. */
  assumptions: Readonly<Partial<Record<string, AssumptionStatus>>>;
  note?: string;
}

export type Arrivals =
  | { mode: "interarrival"; time: Distribution }
  | { mode: "rate"; perHour: number };

export type Block =
  | (BlockBase & { kind: "source"; arrivals: Arrivals; limit: Capacity })
  | (BlockBase & { kind: "sink" })
  | (BlockBase & { kind: "queue"; capacity: Capacity; discipline: "fifo" | "lifo" | "priority" })
  | (BlockBase & { kind: "delay"; duration: Distribution; capacity: Capacity })
  | (BlockBase & {
      kind: "processor";
      duration: Distribution;
      servers: number;
      queueCapacity: Capacity;
      resources: readonly ResourceNeed[];
      downtime: Downtime | null;
    })
  | (BlockBase & { kind: "resourcePool"; capacity: number })
  | (BlockBase & { kind: "router"; probabilityTrue: number })
  | (BlockBase & { kind: "batch"; size: number })
  | (BlockBase & { kind: "split"; copies: number })
  | (BlockBase & { kind: "transportLink"; speed: number; capacity: Capacity })
  | (BlockBase & { kind: "storage"; capacity: Capacity });

export type BlockOfKind<K extends BlockKind> = Extract<Block, { kind: K }>;

/** Output port names. SelectOutput has a "true" and a "false" port like AnyLogic's outT/outF. */
export type PortId = "out" | "outT" | "outF";

export interface Connection {
  id: string;
  from: ObjectId;
  fromPort: PortId;
  to: ObjectId;
  /** Optional binding to a floor path: travel time then follows its length. */
  path?: string;
}

export interface XY {
  x: number;
  y: number;
}

/** Equipment footprint on the floor, metres. Rotation in degrees around the centre. */
export interface Footprint {
  x: number;
  y: number;
  w: number;
  d: number;
  rotation: number;
}

export interface FloorPath {
  id: string;
  name: string;
  from: ObjectId;
  to: ObjectId;
  /** Intermediate points in metres. Endpoints follow the bound equipment centres. */
  via: readonly XY[];
  /** Conveyor or walk speed, m/s. */
  speed: number;
}

export interface FloorArea {
  id: string;
  name: string;
  x: number;
  y: number;
  w: number;
  d: number;
}

export interface FloorLayout {
  width: number;
  depth: number;
  footprints: Readonly<Record<string, Footprint>>;
  paths: readonly FloorPath[];
  areas: readonly FloorArea[];
}

/** Everything the editor can change, with one undo step per change. */
export interface ModelDocument {
  blocks: Readonly<Record<string, Block>>;
  order: readonly ObjectId[];
  connections: readonly Connection[];
  /** Process-diagram positions in canvas pixels. */
  diagram: Readonly<Record<string, XY>>;
  layout: FloorLayout;
}

export interface Scenario {
  id: string;
  name: string;
  overrides: readonly ScenarioOverride[];
}

export interface ScenarioOverride {
  object: ObjectId;
  /** Parameter label as shown to users, e.g. "capacity". */
  parameter: string;
  /**
   * The scenario's value. The baseline is not copied here: it is read from the current
   * document (`WorkspaceSource.parameterValue`), so it can never show what the model held at load time.
   */
  value: string;
}

export interface ProjectSummary {
  name: string;
  revision: number;
  scenarios: readonly Scenario[];
}

/* ---------- run ---------- */

export type RunStatus = "ready" | "running" | "paused" | "completed" | "cancelled" | "failed";
/** One list of block states for the whole app: the kit's, which every state shape and colour covers. */
export type { BlockState };

/** ×N playback; "virtual" runs as fast as the engine can, animation sampled. */
export type RunSpeed = 1 | 2 | 10 | 100 | 1000 | "virtual";

export interface BlockLive {
  state: BlockState;
  /** Entities inside (queue + in service). */
  contents: number;
  /** Entities waiting in the block's queue. */
  queued: number;
  /** Servers or slots in use / available (pools: units seized / capacity). */
  inUse: number;
  capacity: number | null;
  /** Fraction of observed time per state, for utilization breakdown. */
  stateTime: Readonly<Record<BlockState, number>>;
  entered: number;
}

/** Where a token should be drawn: along a connection (t 0→1) or parked at a block. */
export type EntityPlacement =
  | { at: "edge"; connection: string; t: number }
  | { at: "block"; block: ObjectId; slot: number };

export interface EntityLive {
  id: number;
  placement: EntityPlacement;
  rework: boolean;
}

export interface Kpis {
  throughputPerHour: number;
  wip: number;
  meanCycleTimeMin: number | null;
  utilization: number;
  completed: number;
  arrived: number;
}

export interface RunFrame {
  status: RunStatus;
  /** Model time, seconds since run start. */
  time: number;
  speed: RunSpeed;
  events: number;
  blocks: Readonly<Record<string, BlockLive>>;
  entities: readonly EntityLive[];
  kpis: Kpis;
}

export type LogLevel = "info" | "warn" | "error";
export interface LogEntry {
  seq: number;
  time: number;
  level: LogLevel;
  object: ObjectId | null;
  message: string;
}

/* ---------- validation ---------- */

export interface Problem {
  id: string;
  severity: "error" | "warning";
  object: ObjectId | null;
  field?: string;
  message: string;
}

/* ---------- agent ---------- */

export type McpScope = "read" | "write" | "run" | "export";

export interface DiffRow {
  object: string;
  field: string;
  before: string;
  after: string;
}

export interface AgentActivity {
  id: string;
  time: string;
  agent: string;
  command: string;
  scope: McpScope;
  summary: string;
  diff: readonly DiffRow[];
  status: "applied" | "proposed" | "denied" | "reverted";
  /** The model revision this transaction produced, when it changed the model and can be reverted. */
  revision: number | null;
}

/* ---------- experiments ---------- */

export type SeedPolicy = "common" | "independent";

/** Which way a KPI should move for a candidate to count as better. */
export type Direction = "maximize" | "minimize";

export interface ExperimentDefinition {
  id: string;
  name: string;
  kind: "compare" | "variation" | "optimization";
  baseline: string;
  candidates: readonly string[];
  replications: number;
  horizon: Duration;
  warmup: Duration;
  seedPolicy: SeedPolicy;
  baseSeed: number;
  /** KPIs the experiment optimizes. Only these get a better/worse verdict. */
  objectives: Readonly<Partial<Record<ObjectiveKey, Direction>>>;
}

export interface ReplicationProgress {
  scenario: string;
  replication: number;
  /** 0…1 */
  progress: number;
  status: "queued" | "running" | "done" | "failed";
}

export interface ExperimentProgress {
  status: "idle" | "running" | "completed" | "cancelled";
  replications: readonly ReplicationProgress[];
}

export type KpiKey = "throughput" | "cycleTime" | "wip" | "utilization";
/** KPIs that are a single engine metric, so an experiment can rank on them. */
export const OBJECTIVE_KEYS = [
  "throughput",
  "cycleTime",
  "wip",
] as const satisfies readonly KpiKey[];
export type ObjectiveKey = (typeof OBJECTIVE_KEYS)[number];

interface KpiBase {
  key: KpiKey;
  label: string;
  unit: string;
  decimals: number;
  definition: string;
}

/** A KPI with a declared objective: the only kind a better/worse verdict can be given for. */
export type ObjectiveKpi = KpiBase & { objective: Direction };
/** A KPI the experiment only reports; differences are shown signed, without a verdict. */
export type ReportedKpi = KpiBase & { objective: null };
export type KpiDefinition = ObjectiveKpi | ReportedKpi;

/** Station states drawn in the utilization chart; the rest of the window is idle. */
export const UTIL_STATES = [
  "busy",
  "blocked",
  "starved",
  "down",
  "offShift",
] as const satisfies readonly BlockState[];
export type UtilState = (typeof UTIL_STATES)[number];

export interface ScenarioResult {
  scenario: string;
  /** Per-replication values, aligned by replication index (paired by seed). */
  values: Readonly<Record<KpiKey, readonly number[]>>;
  /** Mean share of the window per station state (0…1), from real replication data. */
  utilizationByBlock: readonly ({ block: string } & Readonly<Record<UtilState, number>>)[];
  /** Mean WIP per time bucket (t in hours of model time) with its 95% interval. */
  wipSeries: readonly { t: number; mean: number; lo: number; hi: number }[];
  cycleTimes: readonly number[];
}

export interface ExperimentResults {
  experiment: string;
  kpis: readonly KpiDefinition[];
  scenarios: readonly ScenarioResult[];
  replications: number;
  seeds: readonly number[];
  /** What the results were computed from, to tell whether they still describe the model. */
  provenance: ResultsProvenance;
}

export interface ResultsProvenance {
  /** Model revision the experiment ran on; null when unknown (results read from disk). */
  revision: number | null;
  /** Hash of the baseline model it ran on, comparable with `WorkspaceSource.modelHash`. */
  modelHash: string;
}
