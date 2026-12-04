import { ObjectId } from "@torvel/contracts";
import type { DynamicsDocument } from "../../data/dynamics.ts";
import type { BlockKind, ModelDocument } from "../../data/types.ts";

type Coupling = DynamicsDocument["model"]["couplings"][number];

/**
 * The one link a drawn item can have to the process model (docs/hybrid-time.md, movement
 * couplings), named by the item it hangs on: a service area hands its walkers to a source,
 * a walker source staffs a pool, a road end delivers vehicles to a source, and a vehicle
 * source answers a sink.
 */
export type LinkSlot =
  | { readonly kind: "walkerService"; readonly area: string }
  | { readonly kind: "walkerStaff"; readonly walkers: string }
  | { readonly kind: "vehicleArrivals"; readonly road: string }
  | { readonly kind: "vehicleDepartures"; readonly vehicles: string };

/** What kind of process object each link names. */
const TARGET: Record<LinkSlot["kind"], BlockKind> = {
  walkerService: "source",
  walkerStaff: "resourcePool",
  vehicleArrivals: "source",
  vehicleDepartures: "sink",
};

/** The coupling's process object when it fills `slot`, else null. */
function targetOf(c: Coupling, slot: LinkSlot): string | null {
  switch (slot.kind) {
    case "walkerService":
      return c.kind === slot.kind && c.area === slot.area ? c.source : null;
    case "walkerStaff":
      return c.kind === slot.kind && c.walkers === slot.walkers ? c.pool : null;
    case "vehicleArrivals":
      return c.kind === slot.kind && c.road === slot.road ? c.source : null;
    case "vehicleDepartures":
      return c.kind === slot.kind && c.vehicles === slot.vehicles ? c.sink : null;
  }
}

/** The process object `slot` links to, or null when it has no link. */
export function linkedTo(couplings: readonly Coupling[], slot: LinkSlot): string | null {
  for (const c of couplings) {
    const target = targetOf(c, slot);
    if (target !== null) return target;
  }
  return null;
}

/**
 * The couplings with `slot` linked to the process object `to` (null removes the link); the
 * rest kept in order.
 */
export function withLink(
  couplings: readonly Coupling[],
  slot: LinkSlot,
  to: string | null,
): Coupling[] {
  const kept = couplings.filter((c) => targetOf(c, slot) === null);
  if (to === null) return kept;
  const target = ObjectId.parse(to);
  switch (slot.kind) {
    case "walkerService":
      return [...kept, { kind: slot.kind, area: slot.area, source: target }];
    case "walkerStaff":
      return [...kept, { kind: slot.kind, walkers: slot.walkers, pool: target }];
    case "vehicleArrivals":
      return [...kept, { kind: slot.kind, road: slot.road, source: target }];
    case "vehicleDepartures":
      return [...kept, { kind: slot.kind, sink: target, vehicles: slot.vehicles }];
  }
}

/** The process objects `slot` may name, in model order. */
export function linkTargets(
  doc: ModelDocument,
  slot: LinkSlot,
): { readonly value: string; readonly label: string }[] {
  return doc.order.flatMap((id) => {
    const block = doc.blocks[id];
    return block?.kind === TARGET[slot.kind] ? [{ value: id, label: block.name }] : [];
  });
}
