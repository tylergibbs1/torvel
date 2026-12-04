import type { Layout, Model, ObjectId, Speed, Travel } from "@torvel/contracts";
import type { FlowGraph } from "../graph.ts";
import { mps, type Piece, segmentPieces } from "./graph.ts";
import { cappedSeconds } from "./route.ts";
import { Router, spotOf } from "./router.ts";

/** Travel the engine can time: path and network travel turned into what they take. */
export type ResolvedTravel = Exclude<Travel, { kind: "path" } | { kind: "network" }>;

/** Why a Move To's path or network travel could not be resolved. */
export type TravelProblem =
  | { readonly kind: "noLayout"; readonly path: string | null }
  | { readonly kind: "noPath"; readonly path: string }
  | { readonly kind: "otherLink"; readonly path: string; readonly link: ObjectId }
  | { readonly kind: "ends"; readonly inputs: number; readonly outputs: number }
  | { readonly kind: "unplaced"; readonly object: ObjectId }
  | { readonly kind: "noRoute"; readonly from: ObjectId; readonly to: ObjectId };

export type TravelOutcome =
  | { readonly ok: true; readonly travel: ResolvedTravel }
  | { readonly ok: false; readonly problem: TravelProblem };

/** Resolved travel of every Move To that follows a path or the networks, by object id. */
export type Travels = ReadonlyMap<string, TravelOutcome>;

/**
 * Distance travel over `metres`, or the time the pieces take when a speed limit or a lift
 * slows the mover down. Without limits this is exactly what path travel always resolved to.
 */
function timed(pieces: readonly Piece[], speed: Speed): ResolvedTravel {
  let metres = 0;
  for (const p of pieces) metres += p.metres;
  const seconds = cappedSeconds(pieces, mps(speed));
  return seconds === null
    ? { kind: "distance", distance: { value: metres, unit: "m" }, speed }
    : { kind: "time", time: { kind: "constant", value: seconds, unit: "s" } };
}

/**
 * Path travel takes the length of the segment it names, at the link's speed capped by the
 * segment's limits; network travel takes the shortest network route from the object feeding
 * the link to the one it feeds.
 */
export function resolveTravels(
  model: Model,
  layout: Layout | undefined,
  graph: FlowGraph,
): Travels {
  const out = new Map<string, TravelOutcome>();
  let router: Router | null = null;
  for (const o of model.objects) {
    if (o.kind !== "transportLink") continue;
    const t = o.travel;
    if (t.kind !== "path" && t.kind !== "network") continue;
    const fail = (problem: TravelProblem) => out.set(o.id, { ok: false, problem });
    const done = (travel: ResolvedTravel) => out.set(o.id, { ok: true, travel });
    if (!layout) {
      fail({ kind: "noLayout", path: t.kind === "path" ? t.path : null });
      continue;
    }
    if (t.kind === "path") {
      const network = layout.networks.find((n) => n.segments.some((s) => s.id === t.path));
      const segment = network?.segments.find((s) => s.id === t.path);
      if (!network || !segment) fail({ kind: "noPath", path: t.path });
      else if (segment.kind === "path" && segment.transportLink && segment.transportLink !== o.id)
        fail({ kind: "otherLink", path: t.path, link: segment.transportLink });
      else done(timed(segmentPieces(layout, network, segment), t.speed));
      continue;
    }
    const inputs = graph.inputs.get(o.id) ?? [];
    const outputs = graph.outputs.get(o.id) ?? [];
    const from = inputs[0] as ObjectId | undefined;
    const to = outputs[0] as ObjectId | undefined;
    if (inputs.length !== 1 || outputs.length !== 1 || from === undefined || to === undefined) {
      fail({ kind: "ends", inputs: inputs.length, outputs: outputs.length });
      continue;
    }
    const a = layout.objects[from];
    const b = layout.objects[to];
    if (!a || !b) {
      fail({ kind: "unplaced", object: a ? to : from });
      continue;
    }
    router ??= new Router(layout);
    const route = router.way("networks", spotOf(a), spotOf(b));
    if (route) done(timed(route.pieces, t.speed));
    else fail({ kind: "noRoute", from, to });
  }
  return out;
}

/** The resolved travel of `o`: its own when timed or by distance, else from `travels`. */
export function resolveTravel(
  o: { readonly id: string; readonly travel: Travel },
  travels: Travels,
): ResolvedTravel | null {
  if (o.travel.kind !== "path" && o.travel.kind !== "network") return o.travel;
  const r = travels.get(o.id);
  return r?.ok ? r.travel : null;
}

/**
 * The model with every path and network travel replaced by what it resolved to, so the model
 * hash changes when a path or network is redrawn. Models without them come back unchanged.
 */
export function resolvePaths(model: Model, travels: Travels): Model {
  if (travels.size === 0) return model;
  return {
    ...model,
    objects: model.objects.map((o) => {
      if (o.kind !== "transportLink") return o;
      const travel = resolveTravel(o, travels);
      return travel ? { ...o, travel } : o;
    }),
  };
}
