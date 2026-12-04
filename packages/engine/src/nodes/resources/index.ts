import type { PreemptionPolicy } from "@torvel/contracts";
import type { EngineNeed, EnginePriority } from "../../engine-model.ts";
import type { Forwarding, NodeBase, NodeBuilders } from "../build.ts";
import { ReleaseNode } from "./release.ts";
import { SeizeNode } from "./seize.ts";

// The resources family's engine nodes (packages/contracts/src/objects/resources.ts). Pools are
// not flow nodes: they are `EngineModel.pools`, shared with the process family's Services.

export type ResourcesNode =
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
      });

export const RESOURCES_NODES: NodeBuilders<ResourcesNode> = {
  seize: (n, b) => new SeizeNode(b.ctx, n, b.pools, b.arbiter),
  release: (n, b) => new ReleaseNode(b.ctx, n, b.pools),
};
