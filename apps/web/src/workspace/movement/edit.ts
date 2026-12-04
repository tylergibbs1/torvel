import {
  type Movement,
  PedestrianSpace,
  RoadNetwork,
  type RoadSpec,
  roadLength,
  type SignalSpec,
} from "@torvel/contracts";

/**
 * Edits to what a project draws for people and vehicles. Every edit returns the whole next
 * `Movement`, checked against the contract schema, or the reason it cannot apply; the
 * workspace commits a checked result as one undo step (sent as one model.apply op).
 */

export type Space = PedestrianSpace;
export type Network = RoadNetwork;
export type Area = Space["areas"][number];
export type AreaKind = Area["kind"];
export type PedSource = Space["sources"][number];
export type VehicleSource = Network["sources"][number];
type Pt = [number, number];

/** One drawn thing, as the selection names it (`mv:<kind>:<id or wall index>`). */
export type MovementRef =
  | { readonly kind: "wall"; readonly index: number }
  | {
      readonly kind:
        | "area"
        | "walkers"
        | "counter"
        | "road"
        | "signal"
        | "vehicles"
        | "stop"
        | "detector";
      readonly id: string;
    };

const KINDS = [
  "wall",
  "area",
  "walkers",
  "counter",
  "road",
  "signal",
  "vehicles",
  "stop",
  "detector",
] as const;

export function refId(ref: MovementRef): string {
  return `mv:${ref.kind}:${ref.kind === "wall" ? ref.index : ref.id}`;
}

export function parseRef(id: string): MovementRef | null {
  const m = /^mv:([a-z]+):(.+)$/.exec(id);
  const kind = KINDS.find((k) => k === m?.[1]);
  const rest = m?.[2];
  if (!kind || rest === undefined) return null;
  if (kind === "wall") {
    const index = Number(rest);
    return Number.isInteger(index) && index >= 0 ? { kind, index } : null;
  }
  return { kind, id: rest };
}

export type Edit =
  | { readonly ok: true; readonly movement: Movement }
  | { readonly ok: false; readonly problem: EditProblem };

/**
 * Why an edit did not apply: a known gap the view words with t(), or the contract's own
 * message for a value it refused.
 */
export type EditProblem =
  | { readonly kind: "twoPoints" | "needExit" | "noRoad" }
  | { readonly kind: "invalid"; readonly detail: string };

const fail = (problem: EditProblem): Edit => ({ ok: false, problem });
const invalid = (detail: string | undefined): Edit =>
  fail({ kind: "invalid", detail: detail ?? "" });

/** The next movement if both parts still parse; the first problem otherwise. */
function checked(next: { pedestrians?: unknown; traffic?: unknown }): Edit {
  const out: { pedestrians?: Space; traffic?: Network } = {};
  if (next.pedestrians !== undefined) {
    const p = PedestrianSpace.safeParse(next.pedestrians);
    if (!p.success) return invalid(p.error.issues[0]?.message);
    if (!isEmptySpace(p.data)) out.pedestrians = p.data;
  }
  if (next.traffic !== undefined) {
    const t = RoadNetwork.safeParse(next.traffic);
    if (!t.success) return invalid(t.error.issues[0]?.message);
    if (t.data.roads.length > 0) out.traffic = t.data;
  }
  return { ok: true, movement: out };
}

const isEmptySpace = (s: Space) =>
  s.walls.length + s.areas.length + s.sources.length + s.counters.length === 0;

export const space = (m: Movement): Space =>
  m.pedestrians ?? { walls: [], areas: [], sources: [], counters: [], densityCell: 1 };

export const network = (m: Movement): Network => m.traffic ?? (RoadNetwork.parse({}) as Network);

/** `prefix-1`, `prefix-2`, ...: the first not in `taken`. */
function freshId(prefix: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  for (let i = 1; ; i++) if (!used.has(`${prefix}-${i}`)) return `${prefix}-${i}`;
}

function spaceIds(s: Space): string[] {
  return [
    ...s.areas.map((a) => a.id),
    ...s.sources.map((x) => x.id),
    ...s.counters.map((c) => c.id),
  ];
}

function networkIds(n: Network): string[] {
  return [
    ...n.roads.map((r) => r.id),
    ...n.signals.map((x) => x.id),
    ...n.sources.map((x) => x.id),
    ...n.stops.map((x) => x.id),
    ...n.detectors.map((x) => x.id),
  ];
}

const withSpace = (m: Movement, s: Space) => checked({ ...m, pedestrians: s });
const withNetwork = (m: Movement, n: Network) => checked({ ...m, traffic: n });

/* ------------------------------------------------------------------ pedestrians */

export function addWall(m: Movement, points: readonly Pt[]): Edit {
  if (points.length < 2) return fail({ kind: "twoPoints" });
  const s = space(m);
  return withSpace(m, { ...s, walls: [...s.walls, [...points]] });
}

const centre = (poly: readonly Pt[]): Pt => {
  let x = 0;
  let y = 0;
  for (const p of poly) {
    x += p[0];
    y += p[1];
  }
  return [x / poly.length, y / poly.length];
};

/** A new area of `kind` with sensible defaults: one server and a line toward -x for a service. */
export function addArea(
  m: Movement,
  kind: AreaKind,
  polygon: readonly Pt[],
): Edit & { id?: string } {
  const s = space(m);
  const id = freshId(kind, spaceIds(s));
  const poly = [...polygon];
  const [cx, cy] = centre(poly);
  const minX = Math.min(...poly.map((p) => p[0]));
  const area: Area =
    kind === "service"
      ? {
          id,
          kind,
          polygon: poly,
          servers: [[cx, cy]],
          queue: { head: [minX - 0.6, cy], toward: [minX - 6, cy], spacing: 0.6 },
          serviceTime: { kind: "constant", value: 30, unit: "s" },
        }
      : kind === "wait"
        ? { id, kind, polygon: poly, dwell: { kind: "constant", value: 60, unit: "s" } }
        : { id, kind, polygon: poly };
  const r = withSpace(m, { ...s, areas: [...s.areas, area] });
  return r.ok ? { ...r, id } : r;
}

/** Walkers appear in `polygon` and walk to the first exit; the route can be edited after. */
export function addWalkers(m: Movement, polygon: readonly Pt[]): Edit & { id?: string } {
  const s = space(m);
  const exit = s.areas.find((a) => a.kind === "exit");
  if (!exit) return fail({ kind: "needExit" });
  const id = freshId("walkers", spaceIds(s));
  const source: PedSource = {
    id,
    polygon: [...polygon],
    arrivals: { kind: "rate", perHour: 600 },
    route: [exit.id],
    speed: { mean: 1.34, sd: 0.26 },
  };
  const r = withSpace(m, { ...s, sources: [...s.sources, source] });
  return r.ok ? { ...r, id } : r;
}

export function addCounter(m: Movement, from: Pt, to: Pt): Edit & { id?: string } {
  const s = space(m);
  const id = freshId("counter", spaceIds(s));
  const r = withSpace(m, { ...s, counters: [...s.counters, { id, from, to }] });
  return r.ok ? { ...r, id } : r;
}

/* ------------------------------------------------------------------ roads */

/** Ends within this many metres join with a turn. */
const JOIN_DISTANCE = 12;

const dist = (a: readonly number[], b: readonly number[]) =>
  Math.sqrt(((a[0] ?? 0) - (b[0] ?? 0)) ** 2 + ((a[1] ?? 0) - (b[1] ?? 0)) ** 2);
const first = (r: RoadSpec) => r.points[0] as Pt;
const last = (r: RoadSpec) => r.points[r.points.length - 1] as Pt;

/**
 * A new one-lane road along `points` (driving direction). Roads that end near its start
 * turn onto it; it turns onto roads that start near its end.
 */
export function addRoad(m: Movement, points: readonly Pt[]): Edit & { id?: string } {
  if (points.length < 2) return fail({ kind: "twoPoints" });
  const n = network(m);
  const id = freshId("road", networkIds(n));
  const road: RoadSpec = {
    id,
    points: [...points],
    lanes: 1,
    laneWidth: 3.5,
    speedLimit: 13.9,
    end: { kind: "none" },
  };
  const turns = [...n.turns];
  for (const other of n.roads) {
    if (dist(last(other), first(road)) <= JOIN_DISTANCE) turns.push({ from: other.id, to: id });
    if (dist(last(road), first(other)) <= JOIN_DISTANCE) turns.push({ from: id, to: other.id });
  }
  const r = withNetwork(m, { ...n, roads: [...n.roads, road], turns });
  return r.ok ? { ...r, id } : r;
}

/** Vehicles enter at the start of `roadId` and follow the first turn of each road. */
export function addVehicles(m: Movement, roadId: string): Edit & { id?: string } {
  const n = network(m);
  if (!n.roads.some((r) => r.id === roadId)) return fail({ kind: "noRoad" });
  const route = [roadId];
  for (;;) {
    const at = route[route.length - 1];
    const next = n.turns.find((t) => t.from === at && !route.includes(t.to));
    if (!next || route.length >= 16) break;
    route.push(next.to);
  }
  const id = freshId("vehicles", networkIds(n));
  const source: VehicleSource = {
    id,
    perHour: 300,
    headway: "random",
    routes: [{ roads: route, stops: [], weight: 1 }],
    mix: [{ type: n.vehicleTypes[0]?.id ?? "car", weight: 1 }],
  };
  const r = withNetwork(m, { ...n, sources: [...n.sources, source] });
  return r.ok ? { ...r, id } : r;
}

/**
 * A signal for the junction at the end of `roadId`: every road ending within
 * JOIN_DISTANCE of it gets its own 30 s phase, in drawing order.
 */
export function addSignal(m: Movement, roadId: string): Edit & { id?: string } {
  const n = network(m);
  const road = n.roads.find((r) => r.id === roadId);
  if (!road) return fail({ kind: "noRoad" });
  const approaches = n.roads.filter(
    (r) => dist(last(r), last(road)) <= JOIN_DISTANCE * 2 && r.end.kind !== "signal",
  );
  const id = freshId("signal", networkIds(n));
  const signal: SignalSpec = {
    id,
    phases: approaches.map((r) => ({ roads: [r.id], green: 30 })),
    amber: 3,
    allRed: 1,
    offset: 0,
  };
  const joined = new Set(approaches.map((r) => r.id));
  const roads = n.roads.map((r) =>
    joined.has(r.id) ? { ...r, end: { kind: "signal" as const, signal: id } } : r,
  );
  const r = withNetwork(m, { ...n, roads, signals: [...n.signals, signal] });
  return r.ok ? { ...r, id } : r;
}

/** Replaces one item with an edited copy (same id). */
export function replace(m: Movement, ref: MovementRef, item: unknown): Edit {
  const s = space(m);
  const n = network(m);
  const swap = <T extends { id: string }>(list: readonly T[], id: string) =>
    list.map((x) => (x.id === id ? (item as T) : x));
  switch (ref.kind) {
    case "wall":
      return withSpace(m, {
        ...s,
        walls: s.walls.map((w, i) => (i === ref.index ? (item as Pt[]) : w)),
      });
    case "area":
      return withSpace(m, { ...s, areas: swap(s.areas, ref.id) });
    case "walkers":
      return withSpace(m, { ...s, sources: swap(s.sources, ref.id) });
    case "counter":
      return withSpace(m, { ...s, counters: swap(s.counters, ref.id) });
    case "road":
      return withNetwork(m, { ...n, roads: swap(n.roads, ref.id) });
    case "signal":
      return withNetwork(m, { ...n, signals: swap(n.signals, ref.id) });
    case "vehicles":
      return withNetwork(m, { ...n, sources: swap(n.sources, ref.id) });
    case "stop":
      return withNetwork(m, { ...n, stops: swap(n.stops, ref.id) });
    case "detector":
      return withNetwork(m, { ...n, detectors: swap(n.detectors, ref.id) });
  }
}

/** Removes one item and everything that only made sense with it. */
export function remove(m: Movement, ref: MovementRef): Edit {
  const s = space(m);
  const n = network(m);
  switch (ref.kind) {
    case "wall":
      return withSpace(m, { ...s, walls: s.walls.filter((_, i) => i !== ref.index) });
    case "area": {
      const sources = s.sources
        .map((x) => ({ ...x, route: x.route.filter((leg) => leg !== ref.id) }))
        .filter((x) => x.route.length > 0 && x.route.at(-1) !== undefined);
      const areas = s.areas.filter((a) => a.id !== ref.id);
      // A route whose exit went loses its walkers.
      const exits = new Set(areas.filter((a) => a.kind === "exit").map((a) => a.id));
      return withSpace(m, {
        ...s,
        areas,
        sources: sources.filter((x) => exits.has(x.route.at(-1) ?? "")),
      });
    }
    case "walkers":
      return withSpace(m, { ...s, sources: s.sources.filter((x) => x.id !== ref.id) });
    case "counter":
      return withSpace(m, { ...s, counters: s.counters.filter((x) => x.id !== ref.id) });
    case "road": {
      const roads = n.roads
        .filter((r) => r.id !== ref.id)
        .map((r) =>
          (r.end.kind === "yield" || r.end.kind === "stop") && r.end.to.includes(ref.id)
            ? { ...r, end: { ...r.end, to: r.end.to.filter((x) => x !== ref.id) } }
            : r,
        )
        .map((r) =>
          r.end.kind === "yield" && r.end.to.length === 0
            ? { ...r, end: { kind: "none" as const } }
            : r,
        );
      const signals = n.signals
        .map((x) => ({
          ...x,
          phases: x.phases
            .map((p) => ({ ...p, roads: p.roads.filter((r) => r !== ref.id) }))
            .filter((p) => p.roads.length > 0),
        }))
        .filter((x) => x.phases.length > 0);
      const kept = new Set(signals.map((x) => x.id));
      return withNetwork(m, {
        ...n,
        roads: roads.map((r) =>
          r.end.kind === "signal" && !kept.has(r.end.signal) ? { ...r, end: { kind: "none" } } : r,
        ),
        turns: n.turns.filter((t) => t.from !== ref.id && t.to !== ref.id),
        signals,
        sources: n.sources.filter((x) => x.routes.every((rt) => !rt.roads.includes(ref.id))),
        stops: n.stops.filter((x) => x.road !== ref.id),
        detectors: n.detectors.filter((x) => x.road !== ref.id),
      });
    }
    case "signal":
      return withNetwork(m, {
        ...n,
        signals: n.signals.filter((x) => x.id !== ref.id),
        roads: n.roads.map((r) =>
          r.end.kind === "signal" && r.end.signal === ref.id ? { ...r, end: { kind: "none" } } : r,
        ),
      });
    case "vehicles":
      return withNetwork(m, { ...n, sources: n.sources.filter((x) => x.id !== ref.id) });
    case "stop":
      return withNetwork(m, {
        ...n,
        stops: n.stops.filter((x) => x.id !== ref.id),
        sources: n.sources.map((x) => ({
          ...x,
          routes: x.routes.map((rt) => ({ ...rt, stops: rt.stops.filter((st) => st !== ref.id) })),
        })),
      });
    case "detector":
      return withNetwork(m, { ...n, detectors: n.detectors.filter((x) => x.id !== ref.id) });
  }
}

/** Every point of an item, for hit-testing, framing and moving. */
export function itemPoints(m: Movement, ref: MovementRef): readonly Pt[] {
  const s = space(m);
  const n = network(m);
  switch (ref.kind) {
    case "wall":
      return s.walls[ref.index] ?? [];
    case "area":
      return s.areas.find((a) => a.id === ref.id)?.polygon ?? [];
    case "walkers":
      return s.sources.find((a) => a.id === ref.id)?.polygon ?? [];
    case "counter": {
      const c = s.counters.find((a) => a.id === ref.id);
      return c ? [c.from, c.to] : [];
    }
    case "road":
      return n.roads.find((r) => r.id === ref.id)?.points ?? [];
    case "signal":
      return n.roads.filter((r) => r.end.kind === "signal" && r.end.signal === ref.id).map(last);
    case "vehicles": {
      const src = n.sources.find((x) => x.id === ref.id);
      const road = n.roads.find((r) => r.id === src?.routes[0]?.roads[0]);
      return road ? [first(road)] : [];
    }
    case "stop":
    case "detector": {
      const at =
        ref.kind === "stop"
          ? n.stops.find((x) => x.id === ref.id)
          : n.detectors.find((x) => x.id === ref.id);
      const road = n.roads.find((r) => r.id === at?.road);
      return road && at ? [pointAlong(road.points, at.at)] : [];
    }
  }
}

/** The point `at` metres along a polyline (its end beyond its length). */
export function pointAlong(points: readonly Pt[], at: number): Pt {
  let left = at;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1] as Pt;
    const b = points[i] as Pt;
    const len = dist(a, b);
    if (left <= len && len > 0) {
      const f = left / len;
      return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
    }
    left -= len;
  }
  return (points[points.length - 1] ?? [0, 0]) as Pt;
}

export { roadLength };

/* ------------------------------------------------------------------ properties */

/** The same area as another kind, keeping its id (routes still name it); new fields default. */
export function asKind(area: Area, kind: AreaKind): Area {
  if (area.kind === kind) return area;
  const fresh = addArea({}, kind, area.polygon);
  const made = fresh.ok ? fresh.movement.pedestrians?.areas[0] : undefined;
  return made ? { ...made, id: area.id } : area;
}

/** `count` servers in a row across the middle of the area's bounding box. */
export function serversFor(polygon: readonly Pt[], count: number): Pt[] {
  const xs = polygon.map((p) => p[0]);
  const ys = polygon.map((p) => p[1]);
  const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
  const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  return Array.from({ length: count }, (_, i): Pt => [x0 + ((i + 0.5) * (x1 - x0)) / count, cy]);
}

export const QUEUE_DIRECTIONS = ["left", "right", "up", "down"] as const;
export type QueueDirection = (typeof QUEUE_DIRECTIONS)[number];
const STEP: Readonly<Record<QueueDirection, Pt>> = {
  left: [-1, 0],
  right: [1, 0],
  up: [0, -1],
  down: [0, 1],
};

/** Which way a line grows from its head, to the nearest of the four. */
export function queueDirection(q: { head: Pt; toward: Pt }): QueueDirection {
  const dx = q.toward[0] - q.head[0];
  const dy = q.toward[1] - q.head[1];
  if (Math.abs(dx) >= Math.abs(dy)) return dx < 0 ? "left" : "right";
  return dy < 0 ? "up" : "down";
}

export function queueToward(head: Pt, dir: QueueDirection): Pt {
  const [sx, sy] = STEP[dir];
  return [head[0] + sx * 6, head[1] + sy * 6];
}

/** Every drawn item that can be selected, in drawing order: walls, areas, sources, counters, roads, signals. */
export function drawnRefs(m: Movement): MovementRef[] {
  const s = space(m);
  const n = network(m);
  return [
    ...s.walls.map((_, index): MovementRef => ({ kind: "wall", index })),
    ...s.areas.map((a): MovementRef => ({ kind: "area", id: a.id })),
    ...s.sources.map((x): MovementRef => ({ kind: "walkers", id: x.id })),
    ...s.counters.map((c): MovementRef => ({ kind: "counter", id: c.id })),
    ...n.roads.map((x): MovementRef => ({ kind: "road", id: x.id })),
    ...n.signals.map((x): MovementRef => ({ kind: "signal", id: x.id })),
  ];
}
