import type { FamilyFlowObject, NodeCompilers } from "./context.ts";

// Compiles the resources family (packages/contracts/src/objects/resources.ts) to engine nodes.
// Resource pools are not flow nodes: compile.ts turns them into `EngineModel.pools`.

export const RESOURCES_COMPILERS: NodeCompilers<FamilyFlowObject<"resources">> = {
  seize: (o, cx) => ({
    kind: "seize",
    id: o.id,
    next: cx.next(o),
    capacity: cx.cap(o.capacity),
    sets: o.resourceSets.map((set) =>
      set.map((r) => ({ pool: cx.pool(r.pool), quantity: r.quantity })),
    ),
    priority: o.priority === undefined ? null : cx.priority(o.priority),
    preemption: o.preemption,
  }),
  release: (o, cx) => ({
    kind: "release",
    id: o.id,
    next: cx.next(o),
    pools: o.release.kind === "all" ? null : o.release.pools.map(cx.pool),
  }),
};
