import {
  type DispatchRule,
  METRES_PER_SECOND_PER_SPEED_UNIT,
  vehicleKinematics,
} from "@torvel/contracts";
import type { EngineNodeOfKind } from "@torvel/engine";
import { endsOf, type FleetRouting } from "../fleet/routes.ts";
import { type CompileContext, type FamilyFlowObject, must, type NodeCompilers } from "./context.ts";

// Compiles the fleet family (packages/contracts/src/objects/fleet.ts) to engine nodes.

const SECONDS_PER_HOUR = 3600;
const METRES_PER_KM = 1000;

function routing(cx: CompileContext, fleet: string): FleetRouting {
  const r = cx.fleets.get(fleet);
  return must(r?.ok ? r.routing : null, `${fleet} routes`);
}

function dispatch(
  rule: DispatchRule,
  id: string,
  cx: CompileContext,
): EngineNodeOfKind<"fleet">["dispatch"] {
  switch (rule.kind) {
    case "priority":
      return { kind: "priority", priority: cx.priority(rule.priority) };
    case "expression":
      return { kind: "expression", field: cx.expr(rule.expr, `${id}.dispatch.expr`) };
    default:
      return { kind: rule.kind };
  }
}

export const FLEET_COMPILERS: NodeCompilers<FamilyFlowObject<"fleet">> = {
  fleet: (o, cx) => {
    const r = routing(cx, o.id);
    const k = vehicleKinematics(o.vehicle);
    const b = o.battery;
    return {
      kind: "fleet",
      id: o.id,
      vehicles: o.vehicles,
      loads: o.loads,
      kinematics: {
        speed: k.speed.value * METRES_PER_SECOND_PER_SPEED_UNIT[k.speed.unit],
        acceleration: k.acceleration.value,
        deceleration: k.deceleration.value,
      },
      sites: r.sites,
      routes: r.routes,
      zones: r.zones,
      dispatch: dispatch(o.dispatch, o.id, cx),
      parkHome: o.parking === "home",
      battery:
        b === undefined
          ? null
          : {
              usePerMetre: b.usePerKm / METRES_PER_KM,
              chargePerSecond: b.chargeRate / SECONDS_PER_HOUR,
              taperFrom: b.taperFrom,
              rechargeBelow: b.rechargeBelow,
              chargeTo: b.chargeTo,
              chargers: b.chargers,
              initial: b.initial,
            },
    };
  },
  fleetTransport: (o, cx) => {
    const r = routing(cx, o.fleet);
    const ends = endsOf(cx.graph, o.id);
    const site = (id: string) => {
      const i = r.sites.indexOf(id as (typeof r.sites)[number]);
      return must(i < 0 ? null : i, `${o.id} site ${id}`);
    };
    const { from, to } = must("from" in ends ? ends : null, `${o.id} ends`);
    return {
      kind: "fleetTransport",
      id: o.id,
      next: cx.next(o),
      fleet: cx.node(o.fleet),
      pickup: site(from),
      dropoff: site(to),
      capacity: cx.cap(o.capacity),
      loadTime: o.loadTime ? cx.dist(o.loadTime, `${o.id}.loadTime`) : null,
      unloadTime: o.unloadTime ? cx.dist(o.unloadTime, `${o.id}.unloadTime`) : null,
    };
  },
};
