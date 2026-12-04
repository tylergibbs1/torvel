import { Distribution, PositiveDuration } from "@torvel/contracts";
import { distributionTicks } from "@torvel/model";
import { z } from "zod";

const Id = z
  .string()
  .regex(/^[a-z][a-z0-9_-]{0,63}$/, "ids are lowercase letters, digits, - and _")
  .describe("Lowercase id.");
const Coord = z.number().finite().min(-100_000).max(100_000);
const Point = z.tuple([Coord, Coord]).describe("[x, y] in metres.");
const Seconds = z.number().positive().max(3600);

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

export const Road = z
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

export const DEFAULT_VEHICLE_TYPES = [
  { id: "car", length: 5, v0: 15, T: 1.0, s0: 2, a: 1.5, b: 1.5, politeness: 0.2 },
  { id: "truck", length: 12, v0: 12, T: 1.5, s0: 3, a: 0.6, b: 1.2, politeness: 0.2 },
] as const;

export const TrafficScenario = z
  .object({
    duration: PositiveDuration,
    seed: z.number().int().nonnegative().max(2_147_483_647).default(1),
    stepMs: z.number().int().min(20).max(500).default(100).describe("Fixed step, ms."),
    roads: z.array(Road).min(1).max(2000),
    turns: z.array(Turn).max(8000).default([]),
    signals: z.array(Signal).max(500).default([]),
    vehicleTypes: z
      .array(VehicleType)
      .max(32)
      .default([...DEFAULT_VEHICLE_TYPES]),
    sources: z.array(Source).min(1).max(256),
    stops: z.array(Stop).max(1000).default([]),
    detectors: z.array(Detector).max(1000).default([]),
  })
  .strict()
  .superRefine((s, ctx) => {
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
        for (const to of e.to)
          if (!roads.has(to)) issue(`no road ${to}`, ["roads", i, "end", "to"]);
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
      else if (st.at > roadLength(r.points))
        issue("beyond the end of its road", ["stops", i, "at"]);
      if (distributionTicks(st.dwell) === null) issue("dwell too large", ["stops", i, "dwell"]);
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
  });
export type TrafficScenario = z.infer<typeof TrafficScenario>;
export type TrafficScenarioInput = z.input<typeof TrafficScenario>;
export type RoadSpec = z.infer<typeof Road>;
export type VehicleTypeSpec = z.infer<typeof VehicleType>;

export function roadLength(points: readonly (readonly [number, number])[]): number {
  let len = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1] as readonly [number, number];
    const b = points[i] as readonly [number, number];
    len += Math.sqrt((b[0] - a[0]) * (b[0] - a[0]) + (b[1] - a[1]) * (b[1] - a[1]));
  }
  return len;
}
