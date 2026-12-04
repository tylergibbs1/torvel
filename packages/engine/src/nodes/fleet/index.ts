import type { ObjectId } from "@torvel/contracts";
import type { EnginePriority } from "../../engine-model.ts";
import type { FieldExpr } from "../../expr/index.ts";
import type { TickDistribution } from "../../sampling.ts";
import type { Forwarding, NodeBase, NodeBuilders } from "../build.ts";
import type { EngineBattery } from "./battery.ts";
import { FleetNode } from "./fleet.ts";
import type { EngineKinematics } from "./kinematics.ts";
import { FleetTransportNode } from "./transport.ts";

// The fleet family's engine nodes (packages/contracts/src/objects/fleet.ts). A fleet is a node
// no entity enters, so results, history and snapshots treat it like any object.

export type { EngineBattery } from "./battery.ts";
export type { EngineKinematics } from "./kinematics.ts";
export { FleetTransportNode } from "./transport.ts";

/** One drive between two sites: its length and the zones it passes, with where each starts. */
export interface EngineFleetRoute {
  readonly metres: number;
  /** In route order, metres from the start; empty without zone control. */
  readonly zones: readonly { readonly zone: number; readonly at: number }[];
}

export type EngineDispatch =
  | { readonly kind: "nearestIdle" | "fifo" | "external" }
  | { readonly kind: "priority"; readonly priority: EnginePriority }
  | { readonly kind: "expression"; readonly field: FieldExpr };

export type FleetFamilyNode =
  | (NodeBase<"fleet"> & {
      readonly vehicles: number;
      readonly kinematics: EngineKinematics;
      /** Where vehicles stop: `sites[0]` is home (the fleet), then pickups and drop-offs. */
      readonly sites: readonly ObjectId[];
      /** `routes[from][to]` between sites. */
      readonly routes: readonly (readonly EngineFleetRoute[])[];
      /** Zone names (a network node's id, or the corner's coordinates); empty without zone control. */
      readonly zones: readonly string[];
      readonly dispatch: EngineDispatch;
      readonly parkHome: boolean;
      readonly battery: EngineBattery | null;
    })
  | (NodeBase<"fleetTransport"> &
      Forwarding & {
        /** Index of the fleet's node. */
        readonly fleet: number;
        /** Sites of the fleet where entities are picked up and dropped off. */
        readonly pickup: number;
        readonly dropoff: number;
        readonly capacity: number;
        readonly loadTime: TickDistribution | null;
        readonly unloadTime: TickDistribution | null;
      });

export const FLEET_NODES: NodeBuilders<FleetFamilyNode> = {
  fleet: (n, b) => new FleetNode(b.ctx, n),
  fleetTransport: (n, b) => new FleetTransportNode(b.ctx, n),
};
