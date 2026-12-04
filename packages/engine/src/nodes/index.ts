import type { NodeBuilders } from "./build.ts";
import { CONVEYOR_NODES, type ConveyorNode } from "./conveyor/index.ts";
import { DATA_NODES, type DataNode } from "./data/index.ts";
import { FLEET_NODES, type FleetFamilyNode } from "./fleet/index.ts";
import { FLUID_NODES, type FluidNode } from "./fluid/index.ts";
import { PROCESS_NODES, type ProcessNode } from "./process/index.ts";
import { RAIL_NODES, type RailFamilyNode } from "./rail/index.ts";
import { RESOURCES_NODES, type ResourcesNode } from "./resources/index.ts";
import { SPACE_NODES, type SpaceNode } from "./space/index.ts";
import { STORAGE_NODES, type StorageNode } from "./storage/index.ts";

// The engine's node families, one folder each, named as in packages/contracts/src/objects.
// A family adds its folder, its node type to the union and its builders to the table.

/** Every flow node the engine runs. */
export type EngineNode =
  | ProcessNode
  | ResourcesNode
  | SpaceNode
  | ConveyorNode
  | FleetFamilyNode
  | StorageNode
  | FluidNode
  | RailFamilyNode
  | DataNode;

/** Builds each kind's runtime node; a node kind without its builder fails to compile. */
export const BUILD_NODE: NodeBuilders<EngineNode> = {
  ...PROCESS_NODES,
  ...RESOURCES_NODES,
  ...SPACE_NODES,
  ...CONVEYOR_NODES,
  ...FLEET_NODES,
  ...STORAGE_NODES,
  ...FLUID_NODES,
  ...RAIL_NODES,
  ...DATA_NODES,
};

/**
 * Whether `node` stops a decision run (`decisions: true`) for an outside policy's choice: an
 * external router picks a target, a fleet with external dispatch a vehicle. env.reset asks this,
 * so a new kind of decision point is one change here.
 */
export const asksPolicy = (node: EngineNode): boolean =>
  (node.kind === "router" && node.rule.kind === "external") ||
  (node.kind === "fleet" && node.dispatch.kind === "external");
