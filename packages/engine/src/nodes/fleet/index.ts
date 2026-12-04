import type { ObjectId } from "@torvel/contracts";
import type { EnginePriority } from "../../engine-model.ts";
import type { FieldExpr } from "../../expr/index.ts";
import type { TickDistribution } from "../../sampling.ts";
import type { Forwarding, NodeBase, NodeBuilders } from "../build.ts";
import type { EngineBattery } from "./battery.ts";
import { FleetNode } from "./fleet.ts";
import type { EngineKinematics, EngineStretch } from "./kinematics.ts";
import { FleetTransportNode } from "./transport.ts";

// The fleet family's engine nodes (packages/contracts/src/objects/fleet.ts). A fleet is a node
// no entity enters, so results, history and snapshots treat it like any object.

export type { EngineBattery } from "./battery.ts";
export type { EngineKinematics, EngineStretch } from "./kinematics.ts";
export { FleetTransportNode } from "./transport.ts";

/** One drive between two sites: its length, speed rules, and the zones it passes. */
export interface EngineFleetRoute {
  readonly metres: number;
  /** The route's stretches in order; their metres add up to `metres`. */
  readonly stretches: readonly EngineStretch[];
  /**
   * Zones in the order the route enters them: held from `at` (metres from the start) until the
   * vehicle reaches `until`. Empty without zone control.
   */
  readonly zones: readonly EngineZoneSpan[];
  /** `shared[k]`: metres this route runs together with the route from the same start to site k. */
  readonly shared: readonly number[];
  /** Whether a vehicle may drive it backwards (the way back is the same way). */
  readonly reversible: boolean;
}

export interface EngineZoneSpan {
  readonly zone: number;
  readonly at: number;
  readonly until: number;
}

export type EngineDispatch =
  | { readonly kind: "nearestIdle" | "fifo" | "external" }
  | { readonly kind: "priority"; readonly priority: EnginePriority }
  | { readonly kind: "expression"; readonly field: FieldExpr };

export type FleetFamilyNode =
  | (NodeBase<"fleet"> & {
      readonly vehicles: number;
      /** Entities one vehicle carries at once. */
      readonly loads: number;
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
