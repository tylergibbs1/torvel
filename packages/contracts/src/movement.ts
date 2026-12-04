import { z } from "zod";
import { Distribution } from "./distribution.ts";
import { PositiveDuration } from "./units.ts";

/**
 * Pedestrian spaces and road networks as a project keeps them (`layout.movement`) and as
 * `pedestrian.run` and `traffic.run` take them. A space or network may be incomplete while
 * it is drawn (no exit yet, no source); the run checks that it can run.
 * Coordinates are [x, y] in metres on the same floor as the layout.
 */

const Id = z
  .string()
  .regex(/^[a-z][a-z0-9_-]{0,63}$/, "ids are lowercase letters, digits, - and _")
  .describe("Lowercase id.");
const Coord = z.number().finite().min(-100_000).max(100_000);
// A pair as a two-item array, not z.tuple: tuples become `prefixItems` in JSON Schema,
// which the draft-07 validators of MCP clients read as "no items" in outputs (project.get).
// The length check makes the pair type true.
const Point = z.array(Coord).length(2).describe("[x, y] in metres.") as unknown as z.ZodType<
  [number, number]
>;
const Polygon = z.array(Point).min(3).max(256).describe("Corners in order, metres.");
const Polyline = z.array(Point).min(2).max(1024);
const Seconds = z.number().positive().max(3600);

const AreaBase = { id: Id, polygon: Polygon };

/** Where walkers go. Every route leg names one of these. */
const PedArea = z.discriminatedUnion("kind", [
  z
    .object({ ...AreaBase, kind: z.literal("goal") })
    .strict()
    .describe("Walk until inside, then take the next leg."),
  z
    .object({ ...AreaBase, kind: z.literal("exit") })
    .strict()
    .describe("Walkers leave the model on reaching it; routes end here."),
  z
    .object({ ...AreaBase, kind: z.literal("wait"), dwell: Distribution })
    .strict()
    .describe("Walk in, stand for the dwell time, then go on."),
  z
    .object({
      ...AreaBase,
      kind: z.literal("service"),
      servers: z.array(Point).min(1).max(64).describe("Where each server stands a walker."),
      queue: z
        .object({
          head: Point.describe("First place in the line."),
          toward: Point.describe("The line grows from head toward this point."),
          spacing: z.number().min(0.3).max(2).default(0.6).describe("Metres between places."),
        })
        .strict()
        .refine((q) => q.head[0] !== q.toward[0] || q.head[1] !== q.toward[1], {
          message: "toward must differ from head",
        }),
      serviceTime: Distribution,
    })
    .strict()
    .describe("A counter: one FIFO line feeding identical servers."),
]);

const Arrivals = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("rate"),
      perHour: z.number().positive().max(200_000),
      until: PositiveDuration.optional().describe("Stop creating walkers after this time."),
    })
    .strict()
    .describe("Poisson arrivals at a constant rate."),
  z
    .object({ kind: z.literal("batch"), count: z.number().int().positive().max(20_000) })
    .strict()
    .describe("This many walkers placed at time 0."),
]);

const PedSource = z
  .object({
    id: Id,
    polygon: Polygon.describe("Walkers appear at random free spots inside."),
    arrivals: Arrivals,
    route: z.array(Id).min(1).max(32).describe("Area ids in order; the last is an exit."),
    speed: z
      .object({
        mean: z.number().min(0.2).max(3).default(1.34),
        sd: z.number().min(0).max(1).default(0.26),
      })
      .strict()
      .default({ mean: 1.34, sd: 0.26 })
      .describe("Free walking speed, m/s: normal, clipped to mean ± 2 sd (Weidmann 1993)."),
  })
  .strict();

const PedCounter = z
  .object({ id: Id, from: Point, to: Point })
  .strict()
  .describe("A line that counts crossings: + from its left to its right (facing from→to).");

/** Fields of a pedestrian space, shared with the run scenario in `@torvel/pedestrian`. */
export const PEDESTRIAN_SPACE_SHAPE = {
  walls: z.array(Polyline).max(10_000).default([]).describe("Polylines walkers cannot cross."),
  areas: z.array(PedArea).max(256).default([]),
  sources: z.array(PedSource).max(64).default([]),
  counters: z.array(PedCounter).max(64).default([]),
  densityCell: z.number().min(0.25).max(10).default(1).describe("Density map cell, m."),
};

type SpaceRefs = {
  readonly areas: readonly z.infer<typeof PedArea>[];
  readonly sources: readonly z.infer<typeof PedSource>[];
};

/** Cross-references of a pedestrian space: unique ids, routes through known areas to an exit. */
export function checkPedestrianSpace(s: SpaceRefs, ctx: z.RefinementCtx): void {
  const areas = new Map(s.areas.map((a) => [a.id, a]));
  const ids = [...s.areas.map((a) => a.id), ...s.sources.map((x) => x.id)];
  const dup = ids.find((id, i) => ids.indexOf(id) !== i);
  if (dup) ctx.addIssue({ code: "custom", message: `id ${dup} is used twice`, path: ["areas"] });
  s.sources.forEach((src, i) => {
    src.route.forEach((leg, j) => {
      const area = areas.get(leg);
      if (!area)
        ctx.addIssue({
          code: "custom",
          message: `no area ${leg}`,
          path: ["sources", i, "route", j],
        });
      else if ((area.kind === "exit") !== (j === src.route.length - 1))
        ctx.addIssue({
          code: "custom",
          message: "a route ends at an exit area, and only there",
          path: ["sources", i, "route", j],
        });
    });
  });
}

export const PedestrianSpace = z
  .object(PEDESTRIAN_SPACE_SHAPE)
  .strict()
  .superRefine(checkPedestrianSpace);
export type PedestrianSpace = z.infer<typeof PedestrianSpace>;
export type PedestrianSpaceInput = z.input<typeof PedestrianSpace>;
export type PedArea = z.infer<typeof PedArea>;

/** What a driver does at the end of a road (the stop line), before entering the junction. */
const EndControl = z.discriminatedUnion("kind", [
  z
    .object({ kind: z.literal("none") })
    .strict()
    .describe("Drive straight through."),
  z
    .object({ kind: z.literal("signal"), signal: Id })
    .strict()
    .describe("Go on green; on amber stop if it can comfortably; stop on red."),
  z
    .object({
      kind: z.literal("yield"),
      to: z.array(Id).min(1).max(8).describe("Roads whose traffic has priority."),
      criticalGap: Seconds.default(5).describe("Smallest time gap accepted, s."),
    })
    .strict()
    .describe("Enter only when every priority vehicle is at least the critical gap away."),
  z
    .object({
      kind: z.literal("stop"),
      to: z.array(Id).max(8).default([]),
      criticalGap: Seconds.default(6),
    })
    .strict()
    .describe("Come to a full stop at the line, then enter as for yield."),
]);

const Road = z
  .object({
    id: Id,
    points: z.array(Point).min(2).max(1024).describe("Centreline in driving direction."),
    lanes: z.number().int().min(1).max(6).default(1),
    laneWidth: z.number().min(2).max(6).default(3.5),
    speedLimit: z.number().positive().max(70).default(13.9).describe("m/s."),
    end: EndControl.default({ kind: "none" }),
  })
  .strict();

const Turn = z
  .object({
    from: Id,
    to: Id,
    fromLanes: z
      .array(z.number().int().min(0).max(5))
      .min(1)
      .max(6)
      .optional()
      .describe("Lanes of `from` (0 = rightmost) that may make this turn; default all."),
  })
  .strict()
  .describe("A movement through a junction: the end of one road to the start of another.");

const Phase = z
  .object({ roads: z.array(Id).min(1).max(16), green: Seconds })
  .strict()
  .describe("Roads whose stop line shows green, and for how long (s).");

const Signal = z
  .object({
    id: Id,
    phases: z.array(Phase).min(1).max(16),
    amber: z.number().min(0).max(10).default(3),
    allRed: z.number().min(0).max(30).default(1),
    offset: z.number().min(0).max(3600).default(0).describe("Cycle start, s."),
  })
  .strict();

/** Parameters of the Intelligent Driver Model and MOBIL for one kind of vehicle. */
const VehicleType = z
  .object({
    id: Id,
    length: z.number().min(2).max(30).default(5),
    v0: z.number().positive().max(70).default(15).describe("Desired speed, m/s."),
    T: z.number().min(0.3).max(4).default(1.0).describe("Safe time headway, s."),
    s0: z.number().min(0.5).max(10).default(2).describe("Gap at standstill, m."),
    a: z.number().min(0.2).max(5).default(1.5).describe("Maximum acceleration, m/s²."),
    b: z.number().min(0.5).max(6).default(1.5).describe("Comfortable deceleration, m/s²."),
    politeness: z.number().min(0).max(1).default(0.2).describe("MOBIL p."),
  })
  .strict();

const Stop = z
  .object({
    id: Id,
    road: Id,
    at: z.number().nonnegative().describe("Distance from the road start, m."),
    kind: z
      .enum(["curb", "lot"])
      .describe("curb: stands in its lane; lot: leaves the lane and merges back."),
    capacity: z.number().int().positive().max(10_000).default(1).describe("Lot spaces."),
    dwell: Distribution,
  })
  .strict();

const Route = z
  .object({
    roads: z.array(Id).min(1).max(64),
    stops: z.array(Id).max(16).default([]),
    weight: z.number().positive().default(1),
  })
  .strict();

const Source = z
  .object({
    id: Id,
    perHour: z.number().positive().max(20_000),
    until: PositiveDuration.optional(),
    headway: z
      .enum(["random", "regular"])
      .default("random")
      .describe("random: Poisson arrivals; regular: evenly spaced."),
    routes: z.array(Route).min(1).max(32).describe("The first road is where vehicles enter."),
    mix: z
      .array(z.object({ type: Id, weight: z.number().positive() }).strict())
      .min(1)
      .max(8)
      .default([{ type: "car", weight: 1 }]),
  })
  .strict();

const Detector = z
  .object({ id: Id, road: Id, at: z.number().nonnegative() })
  .strict()
  .describe("Counts vehicles passing a point, all lanes, with their times and speeds.");

const DEFAULT_VEHICLE_TYPES = [
  { id: "car", length: 5, v0: 15, T: 1.0, s0: 2, a: 1.5, b: 1.5, politeness: 0.2 },
  { id: "truck", length: 12, v0: 12, T: 1.5, s0: 3, a: 0.6, b: 1.2, politeness: 0.2 },
] as const;

/** Fields of a road network, shared with the run scenario in `@torvel/traffic`. */
export const ROAD_NETWORK_SHAPE = {
  roads: z.array(Road).max(2000).default([]),
  turns: z.array(Turn).max(8000).default([]),
  signals: z.array(Signal).max(500).default([]),
  vehicleTypes: z
    .array(VehicleType)
    .max(32)
    .default([...DEFAULT_VEHICLE_TYPES]),
  sources: z.array(Source).max(256).default([]),
  stops: z.array(Stop).max(1000).default([]),
  detectors: z.array(Detector).max(1000).default([]),
};

type NetworkRefs = z.infer<z.ZodObject<typeof ROAD_NETWORK_SHAPE>>;

/** Cross-references of a road network: unique ids, known roads, turns along every route. */
export function checkRoadNetwork(s: NetworkRefs, ctx: z.RefinementCtx): void {
  const issue = (message: string, path: (string | number)[]) =>
    ctx.addIssue({ code: "custom", message, path });
  const roads = new Map(s.roads.map((r) => [r.id, r]));
  const signals = new Set(s.signals.map((x) => x.id));
  const types = new Set(s.vehicleTypes.map((t) => t.id));
  const stops = new Map(s.stops.map((x) => [x.id, x]));
  const turns = new Set(s.turns.map((t) => `${t.from}>${t.to}`));
  const all = [
    ...s.roads.map((r) => r.id),
    ...s.signals.map((x) => x.id),
    ...s.sources.map((x) => x.id),
    ...s.stops.map((x) => x.id),
    ...s.detectors.map((x) => x.id),
  ];
  const dup = all.find((id, i) => all.indexOf(id) !== i);
  if (dup) issue(`id ${dup} is used twice`, []);
  s.roads.forEach((r, i) => {
    const e = r.end;
    if (e.kind === "signal" && !signals.has(e.signal))
      issue(`no signal ${e.signal}`, ["roads", i, "end", "signal"]);
    if (e.kind === "yield" || e.kind === "stop")
      for (const to of e.to) if (!roads.has(to)) issue(`no road ${to}`, ["roads", i, "end", "to"]);
  });
  s.turns.forEach((t, i) => {
    const from = roads.get(t.from);
    if (!from) issue(`no road ${t.from}`, ["turns", i, "from"]);
    if (!roads.has(t.to)) issue(`no road ${t.to}`, ["turns", i, "to"]);
    for (const l of t.fromLanes ?? [])
      if (from && l >= from.lanes) issue(`road ${t.from} has no lane ${l}`, ["turns", i]);
  });
  s.signals.forEach((sig, i) => {
    sig.phases.forEach((p, j) => {
      for (const r of p.roads)
        if (!roads.has(r)) issue(`no road ${r}`, ["signals", i, "phases", j]);
    });
  });
  s.stops.forEach((st, i) => {
    const r = roads.get(st.road);
    if (!r) issue(`no road ${st.road}`, ["stops", i, "road"]);
    else if (st.at > roadLength(r.points)) issue("beyond the end of its road", ["stops", i, "at"]);
  });
  s.detectors.forEach((d, i) => {
    const r = roads.get(d.road);
    if (!r) issue(`no road ${d.road}`, ["detectors", i, "road"]);
    else if (d.at > roadLength(r.points)) issue("beyond the end of its road", ["detectors", i]);
  });
  s.sources.forEach((src, i) => {
    for (const m of src.mix)
      if (!types.has(m.type)) issue(`no vehicle type ${m.type}`, ["sources", i]);
    src.routes.forEach((route, j) => {
      route.roads.forEach((r, k) => {
        if (!roads.has(r)) issue(`no road ${r}`, ["sources", i, "routes", j, "roads", k]);
        const next = route.roads[k + 1];
        if (next !== undefined && !turns.has(`${r}>${next}`))
          issue(`no turn from ${r} to ${next}`, ["sources", i, "routes", j, "roads", k]);
      });
      for (const st of route.stops) {
        const stop = stops.get(st);
        if (!stop) issue(`no stop ${st}`, ["sources", i, "routes", j, "stops"]);
        else if (!route.roads.includes(stop.road))
          issue(`stop ${st} is not on this route`, ["sources", i, "routes", j, "stops"]);
      }
    });
  });
}

export const RoadNetwork = z.object(ROAD_NETWORK_SHAPE).strict().superRefine(checkRoadNetwork);
export type RoadNetwork = z.infer<typeof RoadNetwork>;
export type RoadNetworkInput = z.input<typeof RoadNetwork>;
export type RoadSpec = z.infer<typeof Road>;
export type VehicleTypeSpec = z.infer<typeof VehicleType>;
export type SignalSpec = z.infer<typeof Signal>;

/** What a project draws for people and vehicles; either may be absent. */
export const Movement = z
  .object({
    pedestrians: PedestrianSpace.optional(),
    traffic: RoadNetwork.optional(),
  })
  .strict();
export type Movement = z.infer<typeof Movement>;

export function roadLength(points: readonly (readonly [number, number])[]): number {
  let len = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1] as readonly [number, number];
    const b = points[i] as readonly [number, number];
    len += Math.sqrt((b[0] - a[0]) * (b[0] - a[0]) + (b[1] - a[1]) * (b[1] - a[1]));
  }
  return len;
}

export type SignalLight = "green" | "amber" | "red";

/**
 * The light a signal shows a road at model time `nowMs`: phases run in order, each
 * green, then amber, then all-red, from `offset` seconds; a road on no phase is red.
 */
export function signalLight(signal: SignalSpec, road: string, nowMs: number): SignalLight {
  const cycle = signal.phases.reduce((t, p) => t + p.green + signal.amber + signal.allRed, 0);
  let t = (nowMs / 1000 - signal.offset) % cycle;
  if (t < 0) t += cycle;
  for (const p of signal.phases) {
    const inPhase = p.roads.includes(road);
    if (t < p.green) return inPhase ? "green" : "red";
    t -= p.green;
    if (t < signal.amber) return inPhase ? "amber" : "red";
    t -= signal.amber + signal.allRed;
    if (t < 0) return "red";
  }
  return "red";
}
