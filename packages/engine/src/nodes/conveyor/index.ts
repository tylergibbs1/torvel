import type { NodeBase, NodeBuilders } from "../build.ts";
import { AccumulatingBelt } from "./accumulating.ts";
import type { EngineBelt } from "./belt.ts";
import { NonAccumulatingBelt } from "./non-accumulating.ts";
import { type EngineTransfer, TransferNode } from "./transfer.ts";

// The conveyor family's engine nodes (packages/contracts/src/objects/conveyor.ts).

export type { EngineBelt, EngineStation } from "./belt.ts";
export type { EngineDivert, EngineMerge } from "./junction.ts";
export type { EngineTransfer } from "./transfer.ts";

export type ConveyorNode =
  | (NodeBase<"conveyor"> & EngineBelt & { readonly accumulating: boolean })
  | (NodeBase<"transfer"> & EngineTransfer);

export const CONVEYOR_NODES: NodeBuilders<ConveyorNode> = {
  conveyor: (n, b) =>
    n.accumulating ? new AccumulatingBelt(b.ctx, n) : new NonAccumulatingBelt(b.ctx, n),
  transfer: (n, b) => new TransferNode(b.ctx, n),
};
