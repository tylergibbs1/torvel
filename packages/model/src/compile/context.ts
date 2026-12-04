import {
  type Capacity,
  type Model,
  type ModelObject,
  type ObjectFamilyName,
  type ObjectOfFamily,
  type PriorityRule,
  type Timing,
  TorvelError,
} from "@torvel/contracts";
import type {
  EngineEntityType,
  EngineNode,
  EngineNodeOfKind,
  EnginePriority,
  EngineTiming,
  FieldExpr,
  TickDistribution,
} from "@torvel/engine";
import type { FleetRoutes } from "../fleet/routes.ts";
import type { FlowGraph } from "../graph.ts";
import type { Travels } from "../space/index.ts";
import type { StoragePlaces } from "../storage/geometry.ts";
import type { distributionTicks } from "../ticks.ts";

/** Invariant guaranteed by validation; reaching the throw is a compiler bug. */
export function must<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw new TorvelError("internal", `compile: ${what}`);
  return value;
}

/** What every family's node compilers resolve references with. */
export interface CompileContext {
  readonly model: Model;
  readonly graph: FlowGraph;
  readonly travels: Travels;
  /** Each fleet's sites, routes and zones. */
  readonly fleets: FleetRoutes;
  /** Each crane's places and each lift's levels, from the floor plan. */
  readonly storage: StoragePlaces;
  readonly entityTypes: readonly EngineEntityType[];
  /** Index of the attribute `name` in entity type `type`, or null when the type lacks it. */
  attrIndex(type: number, name: string): number | null;
  /** Index of a flow node. */
  node(id: string): number;
  /** Index of the one node `o` feeds. */
  next(o: ModelObject): number;
  dist(d: Parameters<typeof distributionTicks>[0], what: string): TickDistribution;
  /** A time field: its distribution in ticks, or its expression lowered for the engine. */
  timing(t: Timing, what: string): EngineTiming;
  /** A validated expression field (docs/expressions.md), lowered for the engine. */
  expr(text: string, where: string): FieldExpr;
  /** Infinity for an unbounded capacity. */
  cap(c: Capacity): number;
  type(id: string): number;
  pool(id: string): number;
  schedule(id: string | undefined): number | null;
  priority(rule: PriorityRule): EnginePriority;
}

/** Objects the engine runs as flow nodes (resource pools are `EngineModel.pools`). */
export type FlowObject = Extract<ModelObject, { kind: EngineNode["kind"] }>;

/** The flow objects of one family. */
export type FamilyFlowObject<F extends ObjectFamilyName> = Extract<ObjectOfFamily<F>, FlowObject>;

/** One compiler per kind of a family, each producing its own kind of engine node. */
export type NodeCompilers<O extends FlowObject> = {
  readonly [K in O["kind"]]: (
    o: Extract<O, { kind: K }>,
    cx: CompileContext,
  ) => EngineNodeOfKind<K>;
};
