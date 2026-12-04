import type { KindTable, ObjectId, ObjectKind } from "@torvel/contracts";
import type { SimContext } from "../context.ts";
import type { FlowNode } from "./flow-node.ts";
import type { PoolRuntime } from "./pool.ts";
import type { ResourceArbiter } from "./resource-arbiter.ts";

/** What a family's node builders get from the simulation besides the node's spec. */
export interface NodeBuild {
  readonly ctx: SimContext;
  /** The node's index in `EngineModel.nodes`. */
  readonly index: number;
  readonly pools: readonly PoolRuntime[];
  readonly arbiter: ResourceArbiter;
  /** Sources a coupled run drives (see `coupling.ts`). */
  readonly drivenSources: readonly ObjectId[];
}

export interface NodeBase<K extends ObjectKind> {
  readonly kind: K;
  readonly id: ObjectId;
}

/** Nodes with exactly one downstream node (index into `nodes`). */
export interface Forwarding {
  readonly next: number;
}

/** One builder per node kind of a family; the family index merges them. */
export type NodeBuilders<N extends NodeBase<ObjectKind>> = KindTable<N, FlowNode, [NodeBuild]>;
