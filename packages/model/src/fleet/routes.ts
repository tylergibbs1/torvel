import {
  GROUND_LEVEL,
  type Layout,
  type Model,
  type ObjectId,
  type ObjectOfKind,
} from "@torvel/contracts";
import type { FlowGraph } from "../graph.ts";
import { FreeSpace, type Route, Router, spotOf } from "../space/index.ts";

// Where a fleet's vehicles drive: between its home and the pickups and drop-offs of the Fleet
// Transports that use it, by the routing rules of docs/simulation-semantics.md "Space markup".

/** One drive between two sites: its length and, under zone control, the zones it passes. */
export interface FleetRoute {
  readonly metres: number;
  readonly zones: readonly { readonly zone: number; readonly at: number }[];
}

export interface FleetRouting {
  /** `sites[0]` is the fleet (home), then each transport's pickup and drop-off, once each. */
  readonly sites: readonly ObjectId[];
  readonly routes: readonly (readonly FleetRoute[])[];
  /** Zone names: a network node's id where one stands at the corner, else its coordinates. */
  readonly zones: readonly string[];
}

export type FleetProblem =
  | {
      readonly kind: "ends";
      readonly transport: ObjectId;
      readonly inputs: number;
      readonly outputs: number;
    }
  | { readonly kind: "unplaced"; readonly object: ObjectId }
  | { readonly kind: "noRoute"; readonly from: ObjectId; readonly to: ObjectId };

export type FleetOutcome =
  | { readonly ok: true; readonly routing: FleetRouting }
  | { readonly ok: false; readonly problem: FleetProblem };

/** Each fleet's routing, by fleet id. */
export type FleetRoutes = ReadonlyMap<string, FleetOutcome>;

type Fleet = ObjectOfKind<"fleet">;

/** The Fleet Transports that use `fleet`, in model order. */
export const transportsOf = (model: Model, fleet: string) =>
  model.objects.filter(
    (o): o is ObjectOfKind<"fleetTransport"> => o.kind === "fleetTransport" && o.fleet === fleet,
  );

/** A transport's pickup and drop-off: the one object feeding it and the one it feeds. */
export function endsOf(
  graph: FlowGraph,
  transport: string,
): { from: ObjectId; to: ObjectId } | { inputs: number; outputs: number } {
  const inputs = graph.inputs.get(transport) ?? [];
  const outputs = graph.outputs.get(transport) ?? [];
  const from = inputs[0];
  const to = outputs[0];
  return inputs.length === 1 && outputs.length === 1 && from !== undefined && to !== undefined
    ? { from: from as ObjectId, to: to as ObjectId }
    : { inputs: inputs.length, outputs: outputs.length };
}

/** Routing for every fleet in `model`; fleets without a layout are left out (validation says so). */
export function resolveFleetRoutes(
  model: Model,
  layout: Layout | undefined,
  graph: FlowGraph,
): FleetRoutes {
  const out = new Map<string, FleetOutcome>();
  if (layout === undefined) return out;
  let router: Router | null = null;
  for (const fleet of model.objects) {
    if (fleet.kind !== "fleet") continue;
    router ??= new Router(layout);
    out.set(fleet.id, routeFleet(model, layout, graph, fleet, router));
  }
  return out;
}

function routeFleet(
  model: Model,
  layout: Layout,
  graph: FlowGraph,
  fleet: Fleet,
  router: Router,
): FleetOutcome {
  const sites: ObjectId[] = [fleet.id];
  for (const t of transportsOf(model, fleet.id)) {
    const ends = endsOf(graph, t.id);
    if (!("from" in ends))
      return { ok: false, problem: { kind: "ends", transport: t.id, ...ends } };
    for (const s of [ends.from, ends.to]) if (!sites.includes(s)) sites.push(s);
  }
  const spots = [];
  for (const s of sites) {
    const p = layout.objects[s];
    if (p === undefined) return { ok: false, problem: { kind: "unplaced", object: s } };
    spots.push(spotOf(p));
  }
  const zones = new ZoneNames(layout);
  const floors = new Map<string, FreeSpace>();
  const free = (level: string) => {
    let f = floors.get(level);
    if (f === undefined) {
      f = new FreeSpace(layout, level);
      floors.set(level, f);
    }
    return f;
  };
  const routes: FleetRoute[][] = [];
  for (const [i, a] of spots.entries()) {
    const row: FleetRoute[] = [];
    for (const [j, b] of spots.entries()) {
      if (i === j) {
        row.push({ metres: 0, zones: [] });
        continue;
      }
      const route: Route | null =
        fleet.guidance.kind === "network"
          ? router.network(a, b)
          : a.level === b.level
            ? free(a.level).route(a, b)
            : null;
      if (route === null)
        return {
          ok: false,
          problem: { kind: "noRoute", from: sites[i] as ObjectId, to: sites[j] as ObjectId },
        };
      const controlled = fleet.guidance.kind === "network" && fleet.guidance.zoneControl;
      row.push({ metres: route.metres, zones: controlled ? zones.along(route) : [] });
    }
    routes.push(row);
  }
  return { ok: true, routing: { sites, routes, zones: zones.names } };
}

/** Numbers the network corners routes pass, naming each after a node drawn there if any. */
class ZoneNames {
  readonly names: string[] = [];
  private readonly index = new Map<string, number>();
  private readonly nodes = new Map<string, string>();

  constructor(layout: Layout) {
    for (const network of layout.networks)
      for (const n of network.nodes) {
        const k = key(n.level ?? GROUND_LEVEL, n.x, n.y);
        if (!this.nodes.has(k)) this.nodes.set(k, n.id);
      }
  }

  /** The zones of a network route's corners, with how far along the route each one is. */
  along(route: Route): { zone: number; at: number }[] {
    const out: { zone: number; at: number }[] = [];
    let at = 0;
    for (let i = 1; i < route.points.length - 1; i++) {
      at += route.pieces[i - 1]?.metres ?? 0;
      const p = route.points[i];
      if (p === undefined) continue;
      out.push({ zone: this.zone(p.level, p.x, p.y), at });
    }
    return out;
  }

  private zone(level: string, x: number, y: number): number {
    const k = key(level, x, y);
    const known = this.index.get(k);
    if (known !== undefined) return known;
    const n = this.names.length;
    this.names.push(this.nodes.get(k) ?? `(${round3(x)}, ${round3(y)})`);
    this.index.set(k, n);
    return n;
  }
}

const key = (level: string, x: number, y: number) =>
  `${level} ${Math.round(x * 1000)},${Math.round(y * 1000)}`;
const round3 = (v: number) => Math.round(v * 1000) / 1000;
