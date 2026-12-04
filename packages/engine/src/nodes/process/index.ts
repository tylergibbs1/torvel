import type { AttributeValue } from "@torvel/contracts";
import type { EngineDowntime, EnginePriority } from "../../engine-model.ts";
import type { EngineTiming, FieldExpr } from "../../expr/index.ts";
import type { TickDistribution } from "../../sampling.ts";
import type { Forwarding, NodeBase, NodeBuilders } from "../build.ts";
import { TimedBufferNode } from "../timed-buffer.ts";
import { AssembleNode } from "./assemble.ts";
import { BatchNode } from "./batch.ts";
import { GateNode } from "./gate.ts";
import { AssignNode, MeasureEndNode, MeasureStartNode } from "./marks.ts";
import { MatchNode } from "./match.ts";
import { ProcessorNode } from "./processor.ts";
import { QueueNode } from "./queue.ts";
import { RouterNode } from "./router.ts";
import { SinkNode } from "./sink.ts";
import { SourceNode } from "./source.ts";
import { SplitNode, UnbatchNode } from "./split.ts";

// The process family's engine nodes (packages/contracts/src/objects/process.ts).

export type EngineAssignment = {
  readonly attribute: number;
  readonly value:
    | { readonly kind: "fixed"; readonly value: AttributeValue }
    | {
        readonly kind: "choice";
        readonly values: readonly AttributeValue[];
        readonly cumulative: readonly number[];
      }
    /** Evaluated for the entity; a missing value leaves the attribute as it was. */
    | { readonly kind: "expression"; readonly field: FieldExpr };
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
      /** A case holds when its condition is true (a missing value does not hold). */
      readonly cases: readonly { readonly when: FieldExpr; readonly target: number }[];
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

export type EngineQueueDiscipline =
  | { readonly kind: "fifo" }
  | { readonly kind: "lifo" }
  | ({ readonly kind: "priority" } & EnginePriority);

/** When a processor gives back the resource units an entity holds. */
export type ReleaseOn = "exit" | "processEnd";

/** See the Gate contract: open with a schedule's shifts, or `count` passes per `interval` ticks. */
export type EngineGateControl =
  | { readonly kind: "schedule"; readonly schedule: number }
  | { readonly kind: "takt"; readonly interval: number; readonly count: number };

export type ProcessNode =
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
  | (NodeBase<"delay"> &
      Forwarding & { readonly duration: EngineTiming; readonly capacity: number })
  | (NodeBase<"processor"> &
      Forwarding & {
        readonly slots: number;
        readonly processTime: EngineTiming;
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
  | (NodeBase<"gate"> & Forwarding & { readonly control: EngineGateControl })
  | (NodeBase<"batch"> & Forwarding & { readonly size: number; readonly outputType: number })
  | (NodeBase<"split"> & Forwarding & { readonly count: number; readonly outputType: number })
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
  | (NodeBase<"unbatch"> & Forwarding)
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
  | (NodeBase<"measureEnd"> & Forwarding & { readonly starts: readonly number[] });

export const PROCESS_NODES: NodeBuilders<ProcessNode> = {
  source: (n, b) => new SourceNode(b.ctx, n, b.drivenSources.includes(n.id)),
  sink: (n, b) => new SinkNode(b.ctx, n),
  queue: (n, b) => new QueueNode(b.ctx, n),
  delay: (n, b) => new TimedBufferNode(b.ctx, n.id, "delay", n.duration, n.capacity),
  processor: (n, b) => new ProcessorNode(b.ctx, n, b.pools, b.arbiter),
  router: (n, b) => new RouterNode(b.ctx, b.index, n),
  gate: (n, b) => new GateNode(b.ctx, n),
  batch: (n, b) => new BatchNode(b.ctx, n),
  split: (n, b) => new SplitNode(b.ctx, n),
  match: (n, b) => new MatchNode(b.ctx, n),
  assemble: (n, b) => new AssembleNode(b.ctx, n),
  unbatch: (n, b) => new UnbatchNode(b.ctx, n),
  assign: (n, b) => new AssignNode(b.ctx, n),
  measureStart: (n, b) => new MeasureStartNode(b.ctx, b.index, n),
  measureEnd: (n, b) => new MeasureEndNode(b.ctx, n),
};
