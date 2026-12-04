import type { EngineFluidSpec } from "../../fluid/index.ts";
import type { NodeBuilders } from "../build.ts";
import { DischargerNode, FillerNode } from "./bulk.ts";
import { FluidCarrierNode } from "./carrier.ts";

// The fluid family's engine nodes (packages/contracts/src/objects/fluid.ts). The network they
// share is in packages/engine/src/fluid/.

export type FluidNode = EngineFluidSpec;

export const FLUID_NODES: NodeBuilders<FluidNode> = {
  bulkSupply: (n, b) => new FluidCarrierNode(b.ctx, n),
  bulkDrain: (n, b) => new FluidCarrierNode(b.ctx, n),
  tank: (n, b) => new FluidCarrierNode(b.ctx, n),
  pipe: (n, b) => new FluidCarrierNode(b.ctx, n),
  valve: (n, b) => new FluidCarrierNode(b.ctx, n),
  blender: (n, b) => new FluidCarrierNode(b.ctx, n),
  filler: (n, b) => new FillerNode(b.ctx, n),
  discharger: (n, b) => new DischargerNode(b.ctx, n),
};
