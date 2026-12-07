import {
  type AttributeAssignment,
  type Battery,
  type CarGroup,
  type DispatchRule,
  type EditorPort,
  type FluidKind,
  type FluidView,
  type Guidance,
  type Locomotive,
  type Movement,
  OBJECT_KINDS,
  type ObjectKind,
  type ObjectOfKind,
  type RailNode,
  type RailSwitch,
  type SpaceMarkup,
  type StatisticResult,
  type StudyRecord,
  type Table,
  type TableArrivals,
  type Timing,
  type Track,
  type TrainStep,
  type Vehicle,
} from "@torvel/contracts";
import type { BlockState, Bounded } from "@torvel/ui";
import { t } from "../locales/t.ts";
import type { Distribution, TimeUnit } from "./distribution.ts";

/**
 * Workspace view of a project. Kinds mirror `@torvel/contracts` (neutral names);
 * the UI shows display labels via BLOCK_LABEL.
 */

declare const objectIdBrand: unique symbol;
export type ObjectId = string & { readonly [objectIdBrand]: true };
export const objectId = (s: string) => s as ObjectId;

/** Block kinds are the contract's object kinds, family by family (packages/contracts/src/objects). */
export type BlockKind = ObjectKind;
export const BLOCK_KINDS: readonly BlockKind[] = OBJECT_KINDS;

export const BLOCK_LABEL: Readonly<Record<BlockKind, string>> = Object.fromEntries(
  BLOCK_KINDS.map((k) => [k, t(`block.${k}`)]),
) as Record<BlockKind, string>;
export const BLOCK_DESCRIPTION: Readonly<Record<BlockKind, string>> = Object.fromEntries(
  BLOCK_KINDS.map((k) => [k, t(`block.${k}.description`)]),
) as Record<BlockKind, string>;

/** Unlimited or a cap: the kit's Bounded, so only BoundedInput can edit one. */
export type Capacity = Bounded;

export interface Duration {
  value: number;
  unit: TimeUnit;
}

export type AssumptionStatus = "measured" | "imported" | "estimated" | "unknown";

/** Where a parameter's value comes from. A parameter with no entry has no source recorded. */
export interface Assumption {
  status: AssumptionStatus;
  /** Free-text provenance, e.g. "Time study, March 2026". */
  source?: string;
}

/** A stop along a belt: where it stands (metres from the start) and how long each item stays. */
export interface ConveyorStation {
  readonly name?: string;
  readonly position: number;
  readonly time: Timing;
  /** On an accumulating belt, whether it holds only its item or halts the belt. */
  readonly stop: "item" | "belt";
}

/** Who enters first when several inputs wait (contracts `MergeRule`). */
export type Merge =
  | { readonly kind: "firstCome" }
  | { readonly kind: "priority"; readonly order: readonly ObjectId[] };

/** Which output an item takes (contracts `DivertRule`). */
export type Divert =
  | { readonly kind: "roundRobin"; readonly to: readonly ObjectId[] }
  | {
      readonly kind: "condition";
      readonly cases: readonly { readonly when: string; readonly to: ObjectId }[];
      readonly default: ObjectId;
    }
  | {
      readonly kind: "destination";
      readonly attribute: string;
      readonly to: readonly ObjectId[];
      readonly default: ObjectId;
    };

export interface ResourceNeed {
  pool: ObjectId;
  quantity: number;
}

export interface Downtime {
  mtbf: Duration;
  mttr: Duration;
}

/** One changeover: switching from `from` to `to` (entity type ids) takes `time`. */
export interface Changeover {
  from: string;
  to: string;
  time: Duration;
}

/** Sequence-dependent setup; `otherwise` covers type changes not listed (null: none). */
export interface Setup {
  changeovers: readonly Changeover[];
  otherwise: Duration | null;
}

/** `[start, end)` from the start of the cycle (shifts, breaks) or of the run (exceptions). */
export interface TimeSpan {
  start: Duration;
  end: Duration;
}

/** Where a pool's units start, how fast they walk (m/s), and where they wait after work. */
export interface PoolMovement {
  home: ObjectId;
  speed: number;
  return: "home" | "stay";
}

/** A shift; `capacity` is how many units of a pool on it are on duty (null: all). */
export interface ShiftSpan extends TimeSpan {
  capacity: number | null;
}

/** A repeating calendar that Services and resource pools follow. */
export interface WorkSchedule {
  id: string;
  name: string;
  cycle: Duration;
  shifts: readonly ShiftSpan[];
  breaks: readonly TimeSpan[];
  exceptions: readonly TimeSpan[];
}

export interface EntityTypeRef {
  id: string;
  name: string;
  /** Attribute names, sorted. */
  attributes: readonly string[];
  /** The number attributes among them. */
  numbers: readonly string[];
}

/** When a Gate is open: on a schedule's shifts (null: none chosen yet), or `count` per `interval`. */
export type GateControl =
  | { mode: "schedule"; schedule: string | null }
  | { mode: "takt"; interval: Duration; count: number };

/** One line of a bill of materials: `quantity` entities of `entityType`. */
export interface BomLine {
  entityType: string;
  quantity: number;
}

/** Planned stops: one of `duration` (its mean) once `every` has passed since the last one. */
export interface Maintenance {
  every: Duration;
  duration: Duration;
}

interface BlockBase {
  id: ObjectId;
  name: string;
  /** Assumption per parameter key (e.g. "duration"); "" is about the whole block. Missing = no source. */
  assumptions: Readonly<Partial<Record<string, Assumption>>>;
  note?: string;
}

export type Arrivals =
  | { mode: "interarrival"; time: Distribution }
  | { mode: "rate"; perHour: number };

export type Block =
  | (BlockBase & { kind: "source"; arrivals: Arrivals; limit: Capacity })
  | (BlockBase & { kind: "sink" })
  | (BlockBase & {
      kind: "queue";
      capacity: Capacity;
      discipline: "fifo" | "lifo" | "priority";
      /** What a full queue does with an arriving entity: refuse it, or drop it. */
      whenFull: "block" | "drop";
      /** How long an entity waits before it leaves, or moves on through the timeout port. */
      timeout: QueueTimeout | null;
    })
  | (BlockBase & { kind: "delay"; duration: Timing; capacity: Capacity })
  | (BlockBase & {
      kind: "processor";
      duration: Timing;
      servers: number;
      queueCapacity: Capacity;
      resources: readonly ResourceNeed[];
      downtime: Downtime | null;
      maintenance: Maintenance | null;
      setup: Setup | null;
      /** Schedule id; null: always on. */
      schedule: string | null;
    })
  | (BlockBase & {
      kind: "resourcePool";
      capacity: number;
      schedule: string | null;
      /** Units walk to the Services that take them; null: they work where they are. */
      movement: PoolMovement | null;
    })
  | (BlockBase & {
      kind: "router";
      probabilityTrue: number;
      /**
       * When set, entities for which this condition expression (docs/expressions.md) holds take
       * the true output and the rest the false one; empty until one is typed.
       */
      condition: string | null;
    })
  | (BlockBase & { kind: "batch"; size: number })
  | (BlockBase & { kind: "split"; copies: number })
  | (BlockBase & {
      kind: "transportLink";
      speed: number;
      capacity: Capacity;
      /** Floor path the move follows; its drawn length sets the distance. null: the modelled distance. */
      path: string | null;
    })
  | (BlockBase & { kind: "storage"; capacity: Capacity })
  /** A belt. */
  | (BlockBase & {
      kind: "conveyor";
      /** Metres, or "drawn": the length of the belt drawn for it in Layout. */
      length: number | "drawn";
      /** m/s */
      speed: number;
      accumulating: boolean;
      /** Item length and the gap kept behind it, metres. */
      itemLength: number;
      gap: number;
      stations: readonly ConveyorStation[];
      merge: Merge;
      /** How it picks an output when it has several; null with one output. */
      divert: Divert | null;
    })
  | (BlockBase & {
      kind: "transfer";
      device: "rightAngle" | "turntable";
      passTime: Duration;
      turnTime: Duration;
      merge: Merge;
      divert: Divert | null;
    })
  /** Arrivals from a table; edited through the CLI and MCP (data.*), shown here as is. */
  | (BlockBase & { kind: "tableSource"; arrivals: TableArrivals })
  | (BlockBase & {
      kind: "seize";
      /** The preferred set; further alternative sets live in the model and are kept. */
      resources: readonly ResourceNeed[];
      /** How many alternative sets the model has after the preferred one (read-only here). */
      alternatives: number;
      capacity: Capacity;
      preemption: PreemptionPolicy;
    })
  | (BlockBase & {
      kind: "release";
      /** Pools whose units are given back; empty gives back everything the entity holds. */
      pools: readonly ObjectId[];
    })
  | (BlockBase & { kind: "gate"; control: GateControl })
  | (BlockBase & {
      kind: "match";
      /** The two entity types paired (null: not chosen yet). */
      types: readonly [string | null, string | null];
      /** Attribute whose values must be equal; null pairs the earliest of each. */
      key: string | null;
      capacity: Capacity;
    })
  | (BlockBase & {
      kind: "assemble";
      parts: readonly BomLine[];
      /** Entity type of the assembly; null: a new "Assembly" type. */
      output: string | null;
    })
  | (BlockBase & { kind: "unbatch" })
  | (BlockBase & { kind: "assign"; assign: readonly AttributeAssignment[] })
  | (BlockBase & { kind: "measureStart" })
  | (BlockBase & { kind: "measureEnd"; starts: readonly ObjectId[] })
  | (BlockBase & {
      kind: "fleet";
      vehicles: number;
      /** Entities one vehicle carries at once. */
      loads: number;
      vehicle: Vehicle;
      guidance: Guidance;
      dispatch: DispatchRule;
      /** Where a free vehicle waits: back at the fleet's home, or where it unloaded. */
      parking: "home" | "stay";
      battery: Battery | null;
    })
  | (BlockBase & {
      kind: "fleetTransport";
      /** The fleet whose vehicles carry; null until one is chosen. */
      fleet: ObjectId | null;
      capacity: Capacity;
      loadTime: Distribution | null;
      unloadTime: Distribution | null;
    })
  | (BlockBase & { kind: "rack" } & ContractFields<"rack">)
  | (BlockBase & { kind: "pickTour" } & ContractFields<"pickTour">)
  | (BlockBase & { kind: "crane" } & ContractFields<"crane">)
  | (BlockBase & { kind: "jib" } & ContractFields<"jib">)
  | (BlockBase & { kind: "lift" } & ContractFields<"lift">)
  | FluidBlock
  | (BlockBase & {
      kind: "railYard";
      nodes: readonly RailNode[];
      tracks: readonly Track[];
      switches: readonly RailSwitch[];
    })
  | (BlockBase & {
      kind: "train";
      /** The yard it runs on; null until one is chosen. */
      yard: ObjectId | null;
      locomotive: Locomotive;
      cars: readonly CarGroup[];
      /** Where it stands at the start; null until a track is chosen. */
      start: { track: string; facing: string } | null;
      itinerary: readonly TrainStep[];
      repeat: boolean;
    })
  | (BlockBase & {
      kind: "railTransport";
      /** The yard its trains run on, and its load and unload tracks; null until chosen. */
      yard: ObjectId | null;
      loadTrack: string | null;
      unloadTrack: string | null;
      capacity: Capacity;
      loadTime: Distribution | null;
      unloadTime: Distribution | null;
    });

/** A kind the editor keeps exactly as the contract writes it (the storage family). */
export type ContractFields<K extends ObjectKind> = Omit<
  ObjectOfKind<K>,
  "id" | "name" | "description" | "kind"
>;

/** A fluid object's own fields, exactly as the model holds them (contracts objects/fluid.ts). */
export type FluidSpec<K extends FluidKind> = Omit<
  ObjectOfKind<K>,
  "id" | "kind" | "name" | "description"
>;
type FluidBlock = { [K in FluidKind]: BlockBase & { kind: K; spec: FluidSpec<K> } }[FluidKind];

/** What happens to an entity whose units a higher-ranked request takes (see the model contract). */
export type PreemptionPolicy = "none" | "wait" | "seizeAnyOther" | "terminate";

export type BlockOfKind<K extends BlockKind> = Extract<Block, { kind: K }>;

/** The unit holders a block uses: a Service's pools, a Fleet Transport's fleet, a train's yard. */
export function holdersUsedBy(b: Block): readonly ObjectId[] {
  if (b.kind === "processor") return b.resources.map((r) => r.pool);
  if (b.kind === "fleetTransport" && b.fleet !== null) return [b.fleet];
  if ((b.kind === "train" || b.kind === "railTransport") && b.yard !== null) return [b.yard];
  return [];
}

/** Output port names. A Select Output has a "true" and a "false" port. */
/** The project file stores the port, so the editor's ports are the contract's. */
export type PortId = EditorPort;

export interface QueueTimeout {
  after: Distribution;
  action: "leave" | "divert";
}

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
  /** The level it stands on; absent for the ground floor. */
  level?: string;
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
  /** Pedestrian space and road network on the floor (layout.movement); either may be absent. */
  movement: Movement;
  /** Levels, networks, walls, semantic areas and floor-plan underlays (layout markup). */
  space: SpaceMarkup;
  schedules: readonly WorkSchedule[];
  /** Model tables (the contract's own type: typed columns and rows), edited in the Data section. */
  tables: readonly Table[];
  /** Entity types, read-only here: the axes of a changeover table. */
  entityTypes: readonly EntityTypeRef[];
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

/** How runs of the project are set up, as saved with it. */
export interface RunSettingsSummary {
  horizon: Duration;
  warmup: Duration;
  replications: number;
  seed: { kind: "sequential"; base: number } | { kind: "explicit"; count: number };
}

export interface ProjectSummary {
  name: string;
  revision: number;
  scenarios: readonly Scenario[];
  runSettings: RunSettingsSummary;
}

/* ---------- run ---------- */

/**
 * Where a run is. `starting` covers the time between Run and the server's first frame (syncing
 * the model, starting the job), so the UI can show that the request was heard.
 */
export type RunStatus =
  | "ready"
  | "starting"
  | "running"
  | "paused"
  | "completed"
  | "cancelled"
  | "failed";

/** Why a run failed, as a user can act on it; the server's own words stay in `message`. */
export type RunFailureReason =
  /** The server answered in a shape this app does not understand (versions differ). */
  | "mismatch"
  /** The connection to the local server dropped mid-run. */
  | "disconnected"
  /** The server stopped answering. */
  | "timeout"
  /** The server refused the model or the request. */
  | "rejected"
  /** The simulation itself stopped with an error. */
  | "engine";

export interface RunFailure {
  readonly reason: RunFailureReason;
  /** The full error text, for Console and the failure tooltip. */
  readonly message: string;
}

/** A frame's status. A failed frame always carries why, and no other frame can. */
export type RunOutcome =
  | { readonly status: Exclude<RunStatus, "failed">; readonly failure?: undefined }
  | { readonly status: "failed"; readonly failure: RunFailure };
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
  /** A fluid block's level, flow and products now. */
  fluid?: FluidView;
}

/**
 * Where a token should be drawn: along a connection (t 0→1), along a Move To's floor path
 * (t 0→1 of its travel), or parked at a block.
 */
export type EntityPlacement =
  | { at: "edge"; connection: string; t: number }
  | { at: "path"; path: string; t: number }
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

export type RunFrame = RunFrameData & RunOutcome;

export interface RunFrameData {
  /** Model time, seconds since run start. */
  time: number;
  /** Where the run ends, seconds of model time. */
  horizon: number;
  /** Statistics are collected from here on, seconds (0: no warm-up). */
  warmup: number;
  speed: RunSpeed;
  events: number;
  blocks: Readonly<Record<string, BlockLive>>;
  entities: readonly EntityLive[];
  kpis: Kpis;
  /** Each user statistic so far (after the warm-up), keyed by its id; absent when none. */
  statistics?: Readonly<Record<string, StatisticResult>>;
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

/** What kind of model item a diff row is about, in the editor's words. */
export type DiffSubject =
  | "block"
  | "connection"
  | "entityType"
  | "schedule"
  | "assumption"
  | "table"
  | "dataset"
  | "statistic"
  | "dashboard"
  | "scenario"
  | "layout"
  | "dynamics"
  | "project";

/**
 * One line of what an added or removed item holds: "Servers 3", or for a scenario's patch
 * "Assembly · Servers 2 → 3" (`before` is the baseline value; null when there is none).
 */
export interface DiffContent {
  readonly field: string;
  readonly before: string | null;
  readonly after: string;
}

/**
 * One changed field of one model item. An added or removed item is a single row with
 * `field: null` (the whole item came or went) and its `contents`, so a proposal never shows a
 * bare name.
 */
export type DiffRow = {
  /** The item's id, so rows group per object and can be shown on the canvas. */
  objectId: string;
  /** Its display name (falls back to the id). */
  object: string;
  subject: DiffSubject;
  before: string;
  after: string;
} & (
  | { change: "changed"; field: string }
  | { change: "added" | "removed"; field: null; contents: readonly DiffContent[] }
);

/**
 * Where an agent command ended up. `proposed` waits for the user. Settled without changing
 * anything: `rejected` (by the user), `expired` (nobody decided in time), `conflict` (the
 * model moved on first), `denied` (the agent lacked the scope), `failed` (any other error).
 */
export type ActivityStatus =
  | "proposed"
  | "applied"
  | "reverted"
  | "rejected"
  | "expired"
  | "conflict"
  | "denied"
  | "failed";
export type UnappliedStatus = Extract<
  ActivityStatus,
  "rejected" | "expired" | "conflict" | "denied" | "failed"
>;

export interface AgentActivity {
  id: string;
  /** Wall-clock time, "14:12:08", for the row. */
  time: string;
  /** The same moment in epoch milliseconds, for grouping into transactions. */
  at: number;
  agent: string;
  command: string;
  scope: McpScope;
  summary: string;
  diff: readonly DiffRow[];
  status: ActivityStatus;
  /** The model revision this transaction produced, when it changed the model and can be reverted. */
  revision: number | null;
  /** Model time of the live run when it happened, seconds; null with no run active. */
  simTime: number | null;
  /**
   * The approval this row is or settled: a waiting proposal's own id, or the approval an applied,
   * rejected or expired entry waited for. Null for an edit the agent made without asking.
   */
  approvalId: string | null;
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
  /** KPIs the experiment optimizes: the first one leads Results and names the best scenario. */
  objectives: Readonly<Partial<Record<ObjectiveKey, Direction>>>;
}

/** Finished replications of one scenario (arm) of an experiment. */
export interface ArmProgress {
  readonly scenario: string;
  readonly done: number;
  readonly total: number;
}

/** Replication counts of an experiment job: per arm, and overall. */
export interface ExperimentCounts {
  readonly arms: readonly ArmProgress[];
  readonly completed: number;
  readonly total: number;
}

declare const runSettings: unique symbol;

/**
 * What an experiment that started ran with, read from its job or its stored result, never from
 * the editor's draft: an agent's experiment has its own replications, horizon and scenarios.
 * Only `settingsOf*` in data/server/experiments.ts make one.
 */
export type RunSettings = RunSettingsFields & { readonly [runSettings]: true };

/** The fields of {@link RunSettings}, before `settingsOf*` vouches for where they came from. */
export interface RunSettingsFields {
  /** Arms, the baseline first. */
  readonly scenarios: readonly string[];
  readonly replications: number;
  readonly horizon: Duration;
  readonly warmup: Duration;
  /** The seed each replication ran with, the same for every arm. */
  readonly seeds: readonly number[];
}

/** Wall-clock times of an experiment job (ms since the epoch), for elapsed and ETA. */
interface Started {
  readonly startedAt: number;
  readonly settings: RunSettings;
}
interface Finished extends Started {
  readonly finishedAt: number;
}

/**
 * An experiment job from the editor's point of view. Each status carries exactly what its view
 * needs: a failure always has a message, only a running job knows its worker count, and idle has
 * no counts at all. `summarizing` is the time between the last replication and the results.
 */
export type ExperimentProgress =
  | { readonly status: "idle" }
  | ({ readonly status: "starting" } & Started & ExperimentCounts)
  | ({ readonly status: "running"; readonly workers: number } & Started & ExperimentCounts)
  | ({ readonly status: "summarizing" } & Started & ExperimentCounts)
  | ({ readonly status: "completed" } & Finished & ExperimentCounts)
  | ({
      readonly status: "cancelled";
      /** Whether Results now shows the partial statistics of the replications that finished. */
      readonly partialResults: boolean;
    } & Finished &
      ExperimentCounts)
  | ({ readonly status: "failed"; readonly message: string } & Finished & ExperimentCounts);

export type ExperimentStatus = ExperimentProgress["status"];

export type KpiKey = "throughput" | "cycleTime" | "wip" | "utilization";
/** KPIs that are a single engine metric, so an experiment can rank on them. */
export const OBJECTIVE_KEYS = [
  "throughput",
  "cycleTime",
  "wip",
] as const satisfies readonly KpiKey[];
export type ObjectiveKey = (typeof OBJECTIVE_KEYS)[number];

/** Every KPI number prints with one of these units; never a bare number. */
export type KpiUnit = "/h" | "min" | "entities" | "%";

/**
 * Where a KPI's values can lie. A `nonNegative` quantity (a count, rate, time or share) gets axes
 * and interval bands floored at 0, because a value below 0 cannot happen.
 */
export type KpiDomain = "nonNegative" | "signed";

interface KpiBase {
  key: KpiKey;
  label: string;
  unit: KpiUnit;
  domain: KpiDomain;
  decimals: number;
  definition: string;
}

/** A KPI with a declared objective: the only kind that can name a best observed scenario. */
export type ObjectiveKpi = KpiBase & { objective: Direction };
/** A KPI the experiment only reports; differences are shown signed, without a verdict. */
export type ReportedKpi = KpiBase & { objective: null };
export type KpiDefinition = ObjectiveKpi | ReportedKpi;

/**
 * Which way each KPI is better for a plant, whatever the experiment optimizes: more output, less
 * waiting, less stock. Utilization has no better side (busier can mean overloaded).
 */
const KPI_GOAL: Readonly<Record<KpiKey, Direction | null>> = {
  throughput: "maximize",
  cycleTime: "minimize",
  wip: "minimize",
  utilization: null,
};

/** The side a KPI's change is judged better on: its objective if declared, else its usual goal. */
export const goalOf = (kpi: KpiDefinition): Direction | null => kpi.objective ?? KPI_GOAL[kpi.key];

/** Station states drawn in the utilization chart; the rest of the window is idle. */
export const UTIL_STATES = [
  "busy",
  "blocked",
  "starved",
  "down",
  "offShift",
  "setup",
] as const satisfies readonly BlockState[];
export type UtilState = (typeof UTIL_STATES)[number];

export interface ScenarioResult {
  /** The arm's id: the key this scenario is looked up by. Never shown. */
  scenario: string;
  /**
   * What the scenario is called on screen, recorded with the run: the arm's label, which is the
   * project scenario's name unless the candidate has a label of its own. The only name Results
   * and Experiments show for an arm.
   */
  name: string;
  /** Per-replication values, aligned by replication index (paired by seed). */
  values: Readonly<Record<KpiKey, readonly number[]>>;
  /** Mean share of the window per station state (0…1), from real replication data. */
  utilizationByBlock: readonly ({ block: string } & Readonly<Record<UtilState, number>>)[];
  /**
   * Busy share (0…1) per replication by block id, aligned with `values` (paired by seed), for
   * the blocks the engine measures. Bounded: replications × stations.
   */
  busyByBlock: Readonly<Record<string, readonly number[]>>;
  /** Mean WIP per time bucket (t in hours of model time) with its 95% interval. */
  wipSeries: readonly { t: number; mean: number; lo: number; hi: number }[];
  /** The engine's constraint verdict for this scenario; "unknown" when none was declared. */
  feasibility: ScenarioFeasibility;
}

export type ScenarioFeasibility = "feasible" | "infeasible" | "inconclusive" | "unknown";

export interface ExperimentResults {
  experiment: string;
  kpis: readonly KpiDefinition[];
  scenarios: readonly ScenarioResult[];
  replications: number;
  seeds: readonly number[];
  /** What the experiment was run with (its planned replications, not only the paired ones). */
  settings: RunSettings;
  /** What the results were computed from, to tell whether they still describe the model. */
  provenance: ResultsProvenance;
  /**
   * Set when the experiment was cancelled: the statistics cover only the replications that
   * finished, `completed` of `planned` in total.
   */
  partial: { completed: number; planned: number } | null;
  /** Set when the experiment was a study (experiment.study): its method, finding and analysis. */
  study: StudyRecord | null;
}

export interface ResultsProvenance {
  /** Model revision the experiment ran on; null when unknown (results read from disk). */
  revision: number | null;
  /**
   * The project's base model it ran on (the server's `baseModelHash`), comparable with
   * `WorkspaceSource.modelHash`; null for results stored before it was recorded.
   */
  modelHash: string | null;
}
