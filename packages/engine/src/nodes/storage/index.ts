import type { NodeBase, NodeBuilders } from "../build.ts";
import { CraneNode, type EngineCrane } from "./crane.ts";
import { type EngineJib, JibNode } from "./jib.ts";
import { type EngineLift, LiftNode } from "./lift.ts";
import { type EnginePickTour, PickTourNode } from "./pick-tour.ts";
import { type EngineRack, RackNode } from "./rack.ts";

// The storage family's engine nodes (packages/contracts/src/objects/storage.ts).

export type { CranePlace, EngineCrane } from "./crane.ts";
export type { EngineJib, EngineJibReach, JibPlace } from "./jib.ts";
export type { EngineLift } from "./lift.ts";
export type { EnginePickTour } from "./pick-tour.ts";
export type { EnginePick, EnginePutAway, EngineRack } from "./rack.ts";
export { type Aisles, aisleDistance, type Routing, type Stop, tourLength } from "./tours.ts";

export type StorageNode =
  | (NodeBase<"rack"> & EngineRack)
  | (NodeBase<"pickTour"> & EnginePickTour)
  | (NodeBase<"crane"> & EngineCrane)
  | (NodeBase<"jib"> & EngineJib)
  | (NodeBase<"lift"> & EngineLift);

export const STORAGE_NODES: NodeBuilders<StorageNode> = {
  rack: (n, b) => new RackNode(b.ctx, n),
  pickTour: (n, b) => new PickTourNode(b.ctx, n),
  crane: (n, b) => new CraneNode(b.ctx, n),
  jib: (n, b) => new JibNode(b.ctx, n),
  lift: (n, b) => new LiftNode(b.ctx, n),
};
