import type { TickDistribution } from "../../sampling.ts";
import type { Forwarding, NodeBase, NodeBuilders } from "../build.ts";
import type { RailKinematics } from "./motion.ts";
import type { EngineYardNet } from "./net.ts";
import { TrainNode } from "./train.ts";
import { RailTransportNode } from "./transport.ts";
import { RailYardNode } from "./yard.ts";

// The rail family's engine nodes (packages/contracts/src/objects/rail.ts). A yard and its
// trains are nodes no entity enters; a Rail Transport holds the entities trains carry.

export type { RailKinematics } from "./motion.ts";
export type { EngineSwitch, EngineTrack, EngineYardNet } from "./net.ts";
export { RailYardNode } from "./yard.ts";

/** One itinerary step, with tracks and transports as indices. */
export type EngineTrainStep =
  | { readonly kind: "move" | "couple"; readonly track: number }
  | { readonly kind: "load"; readonly transport: number; readonly untilFull: boolean }
  | { readonly kind: "unload"; readonly transport: number }
  | { readonly kind: "wait"; readonly ticks: number }
  | { readonly kind: "decouple"; readonly cars: number; readonly front: boolean };

export type RailFamilyNode =
  | (NodeBase<"railYard"> & { readonly net: EngineYardNet })
  | (NodeBase<"train"> & {
      /** Index of the yard's node. */
      readonly yard: number;
      readonly kinematics: RailKinematics;
      readonly locoMetres: number;
      /** Cars from the locomotive back. */
      readonly cars: readonly { readonly metres: number; readonly capacity: number }[];
      /** The start track, and whether the locomotive stands at its `b` end. */
      readonly start: { readonly track: number; readonly atB: boolean };
      /** Steps; `transport` is a node index. */
      readonly itinerary: readonly EngineTrainStep[];
      readonly repeat: boolean;
    })
  | (NodeBase<"railTransport"> &
      Forwarding & {
        readonly yard: number;
        readonly loadTrack: number;
        readonly unloadTrack: number;
        readonly capacity: number;
        readonly loadTime: TickDistribution | null;
        readonly unloadTime: TickDistribution | null;
      });

export const RAIL_NODES: NodeBuilders<RailFamilyNode> = {
  railYard: (n, b) => new RailYardNode(b.ctx, n),
  train: (n, b) => new TrainNode(b.ctx, n),
  railTransport: (n, b) => new RailTransportNode(b.ctx, n),
};
