import type { SimContext } from "../context.ts";
import { FluidNetwork } from "./network.ts";
import type { Connection } from "./solver.ts";
import type { EngineFluidKind, EngineFluidSpec } from "./spec.ts";

// Builds the fluid network from the compiled nodes (docs/simulation-semantics.md, "Fluid and
// bulk"). Specs refer to node indices; the network counts its own parts.

export type { BulkPort } from "./network.ts";
export { FluidNetwork } from "./network.ts";
export type { BaseUnit, EngineFluidSpec, EngineThreshold, EngineValveControl } from "./spec.ts";

const FLUID: ReadonlySet<string> = new Set<EngineFluidKind>([
  "bulkSupply",
  "bulkDrain",
  "tank",
  "pipe",
  "valve",
  "blender",
  "filler",
  "discharger",
]);

const isFluidSpec = (s: { readonly kind: string }): s is EngineFluidSpec => FLUID.has(s.kind);

/** A node that takes part in the fluid network as part `part`. */
export interface FluidMember {
  joinNetwork(network: FluidNetwork, part: number): void;
}

/**
 * Joins every fluid node into one network; does nothing for a model without one. `nodes[i]`
 * runs `specs[i]`; `changed` tells history that node `i` may have changed.
 */
export function wireFluid(
  ctx: SimContext,
  specs: readonly { readonly kind: string }[],
  nodes: readonly unknown[],
  changed: (node: number) => void,
): void {
  const members: number[] = [];
  specs.forEach((s, i) => {
    if (isFluidSpec(s)) members.push(i);
  });
  if (members.length === 0) return;
  const part = new Map(members.map((node, p) => [node, p]));
  const at = (node: number): number => {
    const p = part.get(node);
    if (p === undefined) throw new Error(`node ${node} is not part of the fluid network`);
    return p;
  };
  const local = members.map((node) => renumber(specs[node] as EngineFluidSpec, at));
  const connections: Connection[] = [];
  local.forEach((s, p) => {
    for (const to of s.fluidOut) connections.push({ from: p, to });
  });
  const network = new FluidNetwork(ctx, local, connections, (p) => changed(members[p] as number));
  members.forEach((node, p) => {
    (nodes[node] as FluidMember).joinNetwork(network, p);
  });
}

/** The spec with its node references turned into part numbers. */
function renumber(s: EngineFluidSpec, at: (node: number) => number): EngineFluidSpec {
  const fluidOut = s.fluidOut.map(at);
  switch (s.kind) {
    case "tank":
      return {
        ...s,
        fluidOut,
        thresholds: s.thresholds.map((t) => ({
          ...t,
          actions: t.actions.map((a) => ({ ...a, valve: at(a.valve) })),
        })),
      };
    case "blender":
      return { ...s, fluidOut, recipe: s.recipe.map((r) => ({ ...r, input: at(r.input) })) };
    default:
      return { ...s, fluidOut };
  }
}
