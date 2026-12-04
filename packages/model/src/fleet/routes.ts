import type { Layout, Model, ObjectId, ObjectOfKind } from "@torvel/contracts";
import type { EngineFleetRoute, EngineStretch } from "@torvel/engine";
import type { FlowGraph } from "../graph.ts";
import { FreeSpace, type Piece, type Route, Router, spotOf } from "../space/index.ts";
import { sameWayBack, sharedMetres } from "./turns.ts";
import { ZoneNames } from "./zones.ts";

// Where a fleet's vehicles drive: between its home and the pickups and drop-offs of the Fleet
// Transports that use it, by the routing rules of docs/simulation-semantics.md "Space markup".

/** One drive between two sites: its length, speed rules and, under zone control, its zones. */
export type FleetRoute = EngineFleetRoute;

/** A route's pieces as stretches: each run of pieces under one speed rule, empty ones dropped. */
export function stretchesOf(pieces: readonly Piece[]): EngineStretch[] {
  const out: EngineStretch[] = [];
  for (const p of pieces) {
    if (p.metres === 0) continue;
    const s: EngineStretch =
      p.speed.kind === "fixed"
        ? { kind: "lift", metres: p.metres, mps: p.speed.mps }
        : { kind: "drive", metres: p.metres, cap: p.speed.kind === "cap" ? p.speed.mps : null };
    const last = out[out.length - 1];
    if (last !== undefined && sameRule(last, s))
      out[out.length - 1] = { ...last, metres: last.metres + s.metres };
    else out.push(s);
  }
  return out;
}

const sameRule = (a: EngineStretch, b: EngineStretch) =>
  a.kind === "drive" && b.kind === "drive" ? a.cap === b.cap : false;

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
  const g = fleet.guidance;
  const ways: Route[][] = [];
  for (const [i, a] of spots.entries()) {
    const row: Route[] = [];
    for (const [j, b] of spots.entries()) {
      const route: Route | null =
        i === j
          ? { points: [], pieces: [], metres: 0 }
          : g.kind === "network"
            ? router.network(a, b)
            : a.level === b.level
              ? free(a.level).route(a, b)
              : null;
      if (route === null)
        return {
          ok: false,
          problem: { kind: "noRoute", from: sites[i] as ObjectId, to: sites[j] as ObjectId },
        };
      row.push(route);
    }
    ways.push(row);
  }
  const routes = ways.map((row, i) =>
    row.map(
      (route, j): FleetRoute => ({
        metres: route.metres,
        stretches: stretchesOf(route.pieces),
        zones: g.zoneControl && i !== j ? zones.along(route, g.kind === "network") : [],
        shared: row.map((other) => sharedMetres(route, other)),
        reversible: g.kind === "free" || sameWayBack(route, ways[j]?.[i]),
      }),
    ),
  );
  return { ok: true, routing: { sites, routes, zones: zones.names } };
}
