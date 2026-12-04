import type { TickDistribution } from "../../sampling.ts";
import type { Forwarding, NodeBase, NodeBuilders } from "../build.ts";
import { TimedBufferNode } from "../timed-buffer.ts";

// The space family's engine nodes (packages/contracts/src/objects/space.ts).

export type SpaceNode =
  | (NodeBase<"transportLink"> &
      Forwarding & { readonly travel: TickDistribution; readonly capacity: number })
  | (NodeBase<"storage"> &
      Forwarding & { readonly dwell: TickDistribution | null; readonly capacity: number });

export const SPACE_NODES: NodeBuilders<SpaceNode> = {
  transportLink: (n, b) => new TimedBufferNode(b.ctx, n.id, "transportLink", n.travel, n.capacity),
  storage: (n, b) => new TimedBufferNode(b.ctx, n.id, "storage", n.dwell, n.capacity),
};
