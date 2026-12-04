import type { AttributeValue, EntityTypeId, ObjectId } from "@torvel/contracts";
import type { EngineNode } from "./nodes/index.ts";
import type { TickDistribution } from "./sampling.ts";
import type { EngineObservers } from "./stats-observers.ts";

export type { EngineNode } from "./nodes/index.ts";
export type {
  EngineAssignment,
  EngineGateControl,
  EngineQueueDiscipline,
  EngineRouterRule,
  ReleaseOn,
  SourceBlocking,
} from "./nodes/process/index.ts";

/**
 * Compiled, reference-resolved model the engine executes. Produced by
 * `@torvel/model`'s compiler from a validated project; all times are ticks
 * (1 tick = 1 ms), references are array indices, and `Infinity` marks an
 * explicitly unbounded capacity.
 */
export interface EngineModel {
  readonly entityTypes: readonly EngineEntityType[];
  readonly nodes: readonly EngineNode[];
  readonly pools: readonly EnginePool[];
  readonly schedules: readonly EngineSchedule[];
  /** Datasets and user statistics; absent when the model defines none. */
  readonly observers?: EngineObservers;
}

export interface EngineEntityType {
  readonly id: EntityTypeId;
  /** Attribute names and default values, by attribute index. */
  readonly attributes: readonly { readonly name: string; readonly default: AttributeValue }[];
}

export interface EngineSchedule {
  readonly id: string;
  readonly cycle: number;
  /**
   * Sorted, non-overlapping `[start, end)` working intervals within `[0, cycle]`,
   * with the pool units on duty (null: all of them).
   */
  readonly shifts: readonly {
    readonly start: number;
    readonly end: number;
    readonly capacity: number | null;
  }[];
  /** `[start, end)` intervals within the cycle when work stops even inside a shift. */
  readonly breaks: readonly EngineInterval[];
  /** `[start, end)` intervals of absolute model time when the schedule is closed. */
  readonly exceptions: readonly EngineInterval[];
}

export interface EngineInterval {
  readonly start: number;
  readonly end: number;
}

export interface EnginePool {
  readonly id: ObjectId;
  readonly capacity: number;
  readonly schedule: number | null;
  readonly movement: EngineMovement | null;
}

/** Walking ticks between a moving pool's sites: `sites[0]` is home, the rest the Services that take it. */
export interface EngineMovement {
  readonly sites: readonly ObjectId[];
  /** `ticks[from][to]`. */
  readonly ticks: readonly (readonly number[])[];
  readonly returnHome: boolean;
}

/**
 * Ranks entities by a number attribute (index per entity type; validation
 * guarantees every type has it). `highestFirst`: larger values rank first.
 */
export interface EnginePriority {
  readonly attributeIndexByType: readonly number[];
  readonly highestFirst: boolean;
}

export interface EngineDowntime {
  readonly timeBetweenFailures: TickDistribution;
  readonly timeToRepair: TickDistribution;
  /** What the time between failures measures. */
  readonly clock: "calendar" | "busy";
  /** `resume`: a failure interrupts work, which resumes after repair; `none`: work finishes first. */
  readonly preemption: "resume" | "none";
}

/** Units of the pool at index `pool`. */
export interface EngineNeed {
  readonly pool: number;
  readonly quantity: number;
}

export type EngineNodeOfKind<K extends EngineNode["kind"]> = Extract<EngineNode, { kind: K }>;
