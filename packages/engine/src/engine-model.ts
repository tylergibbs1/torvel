import type {
  AttributeValue,
  EntityTypeId,
  ObjectId,
  ObjectKind,
  PreemptionPolicy,
} from "@torvel/contracts";
import type { TickDistribution } from "./sampling.ts";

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

export type EngineAssignment = {
  readonly attribute: number;
  readonly value:
    | { readonly kind: "fixed"; readonly value: AttributeValue }
    | {
        readonly kind: "choice";
        readonly values: readonly AttributeValue[];
        readonly cumulative: readonly number[];
      };
};

export type EngineRouterRule =
  | {
      readonly kind: "probability";
      readonly targets: readonly number[];
      readonly cumulative: readonly number[];
    }
  | { readonly kind: "roundRobin"; readonly targets: readonly number[] }
  | { readonly kind: "shortestQueue"; readonly targets: readonly number[] }
  /** Chosen through a `DecisionSimulation`; round-robin in an ordinary simulation. */
  | { readonly kind: "external"; readonly targets: readonly number[] }
  | {
      readonly kind: "condition";
      readonly cases: readonly {
        /** Attribute index for each entity type (by type index); null if the type lacks it. */
        readonly attributeIndexByType: readonly (number | null)[];
        readonly op: "=" | "!=" | "<" | "<=" | ">" | ">=";
        readonly value: AttributeValue;
        readonly target: number;
      }[];
      readonly defaultTarget: number;
    }
  | {
      readonly kind: "byAttribute";
      /** Attribute index for each entity type (by type index); null if the type lacks it. */
      readonly attributeIndexByType: readonly (number | null)[];
      readonly cases: readonly { readonly equals: AttributeValue; readonly target: number }[];
      readonly defaultTarget: number;
    };

/** What a source does while its downstream object refuses (see the contract). */
export type SourceBlocking = "queueAtSource" | "pauseArrivals";

/**
 * Ranks entities by a number attribute (index per entity type; validation
 * guarantees every type has it). `highestFirst`: larger values rank first.
 */
export interface EnginePriority {
  readonly attributeIndexByType: readonly number[];
  readonly highestFirst: boolean;
}

export type EngineQueueDiscipline =
  | { readonly kind: "fifo" }
  | { readonly kind: "lifo" }
  | ({ readonly kind: "priority" } & EnginePriority);

/** When a processor gives back the resource units an entity holds. */
export type ReleaseOn = "exit" | "processEnd";

export interface EngineDowntime {
  readonly timeBetweenFailures: TickDistribution;
  readonly timeToRepair: TickDistribution;
  /** What the time between failures measures. */
  readonly clock: "calendar" | "busy";
  /** `resume`: a failure interrupts work, which resumes after repair; `none`: work finishes first. */
  readonly preemption: "resume" | "none";
}

interface NodeBase<K extends ObjectKind> {
  readonly kind: K;
  readonly id: ObjectId;
}

/** Nodes with exactly one downstream node (index into `nodes`). */
interface Forwarding {
  readonly next: number;
}

export type EngineNode =
  | (NodeBase<"source"> &
      Forwarding & {
        readonly entityType: number;
        readonly interarrival: TickDistribution;
        readonly startAt: number;
        readonly maxArrivals: number | null;
        readonly assign: readonly EngineAssignment[];
        readonly whenBlocked: SourceBlocking;
      })
  | (NodeBase<"sink"> & { readonly disposition: "completed" | "scrapped" })
  | (NodeBase<"queue"> &
      Forwarding & {
        readonly capacity: number;
        readonly discipline: EngineQueueDiscipline;
        readonly whenFull: "block" | "drop";
        /** Node a timed-out entity moves to, or null when it leaves the system. */
        readonly timeout: {
          readonly after: TickDistribution;
          readonly divert: number | null;
        } | null;
      })
  | (NodeBase<"processor"> &
      Forwarding & {
        readonly slots: number;
        readonly processTime: TickDistribution;
        readonly resources: readonly { readonly pool: number; readonly quantity: number }[];
        readonly schedule: number | null;
        readonly downtime: EngineDowntime | null;
        /** Planned stops: a downtime whose work in progress always finishes first. */
        readonly maintenance: EngineDowntime | null;
        /** Changeover time by [type it started last][next type]; null: no setup. */
        readonly setup: readonly (readonly (TickDistribution | null)[])[] | null;
        readonly releaseOn: ReleaseOn;
        /** Ranks this station's resource requests; null ranks them 0. */
        readonly resourcePriority: EnginePriority | null;
      })
  | (NodeBase<"router"> & { readonly rule: EngineRouterRule })
  | (NodeBase<"batch"> & Forwarding & { readonly size: number; readonly outputType: number })
  | (NodeBase<"split"> & Forwarding & { readonly count: number; readonly outputType: number })
  | (NodeBase<"delay"> &
      Forwarding & { readonly duration: TickDistribution; readonly capacity: number })
  | (NodeBase<"transportLink"> &
      Forwarding & { readonly travel: TickDistribution; readonly capacity: number })
  | (NodeBase<"storage"> &
      Forwarding & { readonly dwell: TickDistribution | null; readonly capacity: number })
  | (NodeBase<"seize"> &
      Forwarding & {
        readonly capacity: number;
        /** Alternatives in order of preference; each is granted in full or not at all. */
        readonly sets: readonly (readonly EngineNeed[])[];
        /** Ranks this Seize's requests; null ranks them 0. */
        readonly priority: EnginePriority | null;
        readonly preemption: PreemptionPolicy;
      })
  | (NodeBase<"release"> &
      Forwarding & {
        /** Pools whose units are given back; null gives back everything. */
        readonly pools: readonly number[] | null;
      })
  | (NodeBase<"gate"> & Forwarding & { readonly control: EngineGateControl })
  | (NodeBase<"assign"> &
      Forwarding & {
        readonly assign: readonly {
          /** Attribute index for each entity type (by type index); null if the type lacks it. */
          readonly attributeIndexByType: readonly (number | null)[];
          readonly value: EngineAssignment["value"];
        }[];
      })
  | (NodeBase<"measureStart"> & Forwarding)
  /** `starts`: node indices of its Measure starts. */
  | (NodeBase<"measureEnd"> & Forwarding & { readonly starts: readonly number[] })
  | (NodeBase<"match"> &
      Forwarding & {
        /** The two entity types paired, by type index. */
        readonly types: readonly [number, number];
        /** The key attribute's index in each of the two types; null: no key. */
        readonly keys: readonly [number, number] | null;
        /** Entities of each type inside at most; Infinity when unbounded. */
        readonly capacity: number;
      })
  | (NodeBase<"assemble"> &
      Forwarding & {
        readonly parts: readonly { readonly type: number; readonly quantity: number }[];
        readonly outputType: number;
      })
  | (NodeBase<"unbatch"> & Forwarding);

/** See the Gate contract: open with a schedule's shifts, or `count` passes per `interval` ticks. */
export type EngineGateControl =
  | { readonly kind: "schedule"; readonly schedule: number }
  | { readonly kind: "takt"; readonly interval: number; readonly count: number };

/** Units of the pool at index `pool`. */
export interface EngineNeed {
  readonly pool: number;
  readonly quantity: number;
}

export type EngineNodeOfKind<K extends EngineNode["kind"]> = Extract<EngineNode, { kind: K }>;
