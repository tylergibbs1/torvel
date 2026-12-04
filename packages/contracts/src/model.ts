import { z } from "zod";
import { Capacity, QueueCapacity, SlotCount } from "./capacity.ts";
import { Distribution } from "./distribution.ts";
import {
  AssumptionId,
  AttributeName,
  ConnectionId,
  EntityTypeId,
  ObjectId,
  PathId,
  ScheduleId,
} from "./ids.ts";
import { Duration, Length, PositiveDuration, Speed } from "./units.ts";

const Name = z.string().trim().min(1).max(120);
const Description = z.string().max(2000).optional();

// ---------------------------------------------------------------- entity types

export const AttributeDefinition = z.discriminatedUnion("type", [
  z.object({ type: z.literal("number"), default: z.number().finite() }).strict(),
  z.object({ type: z.literal("string"), default: z.string() }).strict(),
]);
export type AttributeDefinition = z.infer<typeof AttributeDefinition>;

export const AttributeValue = z.union([z.number().finite(), z.string()]);
export type AttributeValue = z.infer<typeof AttributeValue>;

export const EntityType = z
  .object({
    id: EntityTypeId,
    name: Name,
    attributes: z.record(AttributeName, AttributeDefinition).default({}),
  })
  .strict();
export type EntityType = z.infer<typeof EntityType>;

// ---------------------------------------------------------------- schedules & downtime

const Interval = { start: Duration, end: PositiveDuration };

/**
 * One working interval inside the repeating cycle: `[start, end)` measured from
 * cycle start. `capacity` is how many units of a resource pool on this
 * schedule are on duty during the shift (all of them when unset); stations
 * ignore it.
 */
export const Shift = z
  .object({ ...Interval, capacity: z.number().int().positive().optional() })
  .strict();
export type Shift = z.infer<typeof Shift>;

/** A repeating interval of the cycle, inside a shift, when no new work starts. */
const ShiftBreak = z.object(Interval).strict();
export type ShiftBreak = z.infer<typeof ShiftBreak>;

/** A dated interval of model time, from the start of the run, when the schedule is closed. */
const ScheduleException = z.object(Interval).strict();
export type ScheduleException = z.infer<typeof ScheduleException>;

/**
 * A repeating shift calendar (a 168 h cycle is a weekly one). Outside its
 * shifts, during its breaks and during its exceptions an object starts no new
 * work; work already in progress finishes (shifts are non-preemptive).
 */
export const Schedule = z
  .object({
    id: ScheduleId,
    name: Name,
    cycle: PositiveDuration,
    shifts: z.array(Shift).min(1),
    breaks: z.array(ShiftBreak).default([]),
    exceptions: z.array(ScheduleException).default([]),
  })
  .strict();
export type Schedule = z.infer<typeof Schedule>;

/**
 * Random breakdowns. `clock` says what the time between failures measures:
 * `calendar` time from the previous repair (idle, starved and off-shift time
 * count, so availability is MTBF / (MTBF + MTTR) at any load) or `busy` time
 * (only time spent processing counts, so a lightly loaded station fails less).
 * `preemption` says what a failure does to work in progress: `resume` stops it
 * at once and resumes it with its remaining time after repair; `none` lets it
 * finish, starting no new work, and the repair begins when it has.
 * Resources held by the station's items stay held while it is down.
 */
export const Downtime = z
  .object({
    timeBetweenFailures: Distribution,
    timeToRepair: Distribution,
    clock: z.enum(["calendar", "busy"]).default("calendar"),
    preemption: z.enum(["resume", "none"]).default("resume"),
  })
  .strict();
export type Downtime = z.infer<typeof Downtime>;

const Changeover = z.object({ from: EntityTypeId, to: EntityTypeId, time: Distribution }).strict();

/**
 * Sequence-dependent setup: before a Service processes an entity whose type
 * differs from the type it started last, it spends the changeover time for
 * that pair, or `otherwise` when the pair is not listed (no setup when
 * neither is given). The first entity and an entity of the same type need no
 * setup unless a changeover lists that pair.
 */
const SetupRule = z
  .object({
    changeovers: z.array(Changeover).max(400).default([]),
    otherwise: Distribution.optional(),
  })
  .strict();

/**
 * Planned maintenance: the station stops for `duration` once `every` has
 * passed since the last maintenance ended (`calendar`) or once it has
 * processed for `every` (`busy`). Work in progress finishes first and no new
 * work starts meanwhile. Independent of `downtime`; the station is down while
 * either holds it.
 */
const Maintenance = z
  .object({
    every: PositiveDuration,
    duration: Distribution,
    clock: z.enum(["calendar", "busy"]).default("calendar"),
  })
  .strict();
export type Maintenance = z.infer<typeof Maintenance>;

// ---------------------------------------------------------------- objects

const base = { id: ObjectId, name: Name, description: Description };

export const AttributeAssignment = z
  .object({
    attribute: AttributeName,
    value: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("fixed"), value: AttributeValue }).strict(),
      z
        .object({
          kind: z.literal("choice"),
          options: z
            .array(
              z.object({ value: AttributeValue, weight: z.number().finite().positive() }).strict(),
            )
            .min(1),
        })
        .strict(),
    ]),
  })
  .strict();
export type AttributeAssignment = z.infer<typeof AttributeAssignment>;

/**
 * Creates entities: the first at `startAt`, then one per `interarrival` sample.
 * `whenBlocked` says what happens while the downstream object refuses:
 * `queueAtSource` keeps arriving on schedule and lines entities up inside the
 * source, in order; `pauseArrivals` holds the one entity
 * and samples the next interarrival time only after it leaves, so the arrival
 * rate drops below the configured one.
 */
export const Source = z
  .object({
    ...base,
    kind: z.literal("source"),
    entityType: EntityTypeId,
    interarrival: Distribution,
    startAt: Duration.default({ value: 0, unit: "s" }),
    maxArrivals: z.number().int().min(1).optional(),
    assign: z.array(AttributeAssignment).default([]),
    whenBlocked: z.enum(["queueAtSource", "pauseArrivals"]).default("queueAtSource"),
  })
  .strict();

/** Removes entities. `scrapped` sinks count toward scrap instead of completions. */
export const Sink = z
  .object({
    ...base,
    kind: z.literal("sink"),
    disposition: z.enum(["completed", "scrapped"]).default("completed"),
  })
  .strict();

/**
 * Ranks entities by a number attribute: `highestFirst` (the usual desktop DES default)
 * or `lowestFirst` (Ciw's priority classes, 0 = most urgent). Equal ranks keep
 * first come, first served. Validation requires the attribute to be a number
 * attribute of every entity type.
 */
export const PriorityRule = z
  .object({
    attribute: AttributeName,
    order: z.enum(["highestFirst", "lowestFirst"]).default("highestFirst"),
  })
  .strict();
export type PriorityRule = z.infer<typeof PriorityRule>;

/** Release order of a queue: first in first out, last in first out, or by priority (stable). */
export const QueueDiscipline = z.union([
  z.enum(["fifo", "lifo"]),
  z.object({ kind: z.literal("priority"), ...PriorityRule.shape }).strict(),
]);
export type QueueDiscipline = z.infer<typeof QueueDiscipline>;

/**
 * How long an entity waits in a queue before giving up (`after`), and where it
 * goes then: it leaves the system (`leave`, counted as dropped) or moves to
 * `to` (`divert`), a connected output other than the queue's main one. The
 * clock starts when the entity enters the queue; leaving normally cancels it.
 */
const QueueTimeout = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("leave"), after: Distribution }).strict(),
  z.object({ kind: z.literal("divert"), after: Distribution, to: ObjectId }).strict(),
]);

/**
 * Buffer. Holds entities until downstream accepts them. `whenFull` says what a
 * full queue does with an entity offered to it: `block` refuses it, so it
 * waits upstream (blocked feeders get in by block time, first come first
 * served); `drop` takes it and removes it from the system, counted as dropped
 * (a loss system, like Ciw's rejection at a full node). A dropping queue may
 * have no places: it passes an entity on at once if the next object takes it
 * and drops it otherwise (M/M/c/c, Erlang B).
 */
export const Queue = z
  .object({
    ...base,
    kind: z.literal("queue"),
    capacity: QueueCapacity,
    discipline: QueueDiscipline.default("fifo"),
    whenFull: z.enum(["block", "drop"]).default("block"),
    timeout: QueueTimeout.optional(),
  })
  .strict()
  .refine((q) => q.whenFull === "drop" || q.capacity.kind === "unbounded" || q.capacity.value > 0, {
    message: "a queue with no places must drop entities (whenFull: drop)",
    path: ["capacity"],
  });

export const ResourceRequirement = z
  .object({ pool: ObjectId, quantity: z.number().int().min(1) })
  .strict();
export type ResourceRequirement = z.infer<typeof ResourceRequirement>;

/**
 * Station with `capacity` parallel slots. An entity is accepted only when a
 * slot is free and every required resource can be granted; all resources are
 * acquired atomically. `releaseOn` says when they are released: `exit` (when
 * the entity leaves, so units stay with a finished entity that is blocked,
 * like Seize–Delay–Release) or `processEnd`. A finished entity keeps its slot
 * (blocked) until downstream accepts it.
 *
 * Resource requests are served first come, first served by the time the
 * waiting entity entered the object it waits in, across all stations sharing a
 * pool. With `resourcePriority`, a station's requests rank by its waiting
 * entity's attribute first (stations without it rank 0; higher ranks go first),
 * then first come, first served. Order is strict: while an earlier request is
 * short of units in a pool, no later request may take units from that pool.
 */
export const Processor = z
  .object({
    ...base,
    kind: z.literal("processor"),
    capacity: SlotCount.default(1),
    processTime: Distribution,
    resources: z.array(ResourceRequirement).default([]),
    schedule: ScheduleId.optional(),
    downtime: Downtime.optional(),
    maintenance: Maintenance.optional(),
    setup: SetupRule.optional(),
    releaseOn: z.enum(["exit", "processEnd"]).default("exit"),
    resourcePriority: PriorityRule.optional(),
  })
  .strict();

/** Units granted together: every requirement in the set, at once, or none of them. */
const ResourceSet = z.array(ResourceRequirement).min(1).max(16);
export type ResourceSet = z.infer<typeof ResourceSet>;

/**
 * What happens to an entity holding units taken at a Seize when a request of
 * strictly higher rank needs them. `none`: they cannot be taken. `wait`: the
 * entity gives the units back, its timed activity stops and it stays where it
 * is until it gets the same units again. `seizeAnyOther`: like `wait`, but it
 * gives back everything it took at that Seize and takes whichever of that
 * Seize's sets comes free first. `terminate`: it gives back every unit it
 * holds and leaves the system, counted as scrapped.
 */
export const PreemptionPolicy = z.enum(["none", "wait", "seizeAnyOther", "terminate"]);
export type PreemptionPolicy = z.infer<typeof PreemptionPolicy>;

/**
 * Takes resource units for the entity, which keeps them while it moves on
 * through any objects until a Release gives them back (or it leaves the
 * system, which gives back whatever it still holds). Entities wait inside the
 * Seize (up to `capacity`) until one of `resourceSets` can be granted in full:
 * the sets are alternatives in order of preference, and one set means all of
 * it. Requests are served by rank (`priority`; none ranks 0), then first come,
 * first served, across every Seize and Service sharing a pool. A Seize request
 * may take units from entities of strictly lower rank whose Seize allows it
 * (`preemption`): the lowest rank first, then the most recent seize.
 */
const Seize = z
  .object({
    ...base,
    kind: z.literal("seize"),
    /** Empty while being set up; validation then refuses to run the model. */
    resourceSets: z.array(ResourceSet).max(8).default([]),
    capacity: Capacity.default({ kind: "unbounded" }),
    priority: PriorityRule.optional(),
    preemption: PreemptionPolicy.default("none"),
  })
  .strict();

/** Which units a Release gives back: everything the entity holds, or only units of `pools`. */
const ReleaseRule = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("all") }).strict(),
  z.object({ kind: z.literal("pools"), pools: z.array(ObjectId).min(1).max(16) }).strict(),
]);
export type ReleaseRule = z.infer<typeof ReleaseRule>;

/** Zero-time pass-through that gives back units the entity took at Seize objects. */
const Release = z
  .object({
    ...base,
    kind: z.literal("release"),
    release: ReleaseRule.default({ kind: "all" }),
  })
  .strict();

/**
 * When a Gate lets entities through. `schedule`: open while the schedule is on
 * shift (closed off shift, in breaks and in dated exceptions). `takt`: lets
 * at most `count` entities through in each `interval`, counted from time 0;
 * a pass not used in one interval is not carried over to the next.
 */
export const GateTakt = z
  .object({
    kind: z.literal("takt"),
    interval: PositiveDuration,
    count: z.number().int().min(1).max(1_000_000).default(1),
  })
  .strict();

const GateControl = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("schedule"), schedule: ScheduleId }).strict(),
  GateTakt,
]);
export type GateControl = z.infer<typeof GateControl>;

/**
 * Zero-time, zero-capacity barrier. While closed, entities wait where they
 * are (in the object before it); while open, an entity passes when the next
 * object takes it.
 */
const Gate = z.object({ ...base, kind: z.literal("gate"), control: GateControl }).strict();

// An array, not a tuple: a tuple's JSON Schema (`prefixItems`) breaks draft-07 tool validators.
const TwoTypes = z
  .array(EntityTypeId)
  .length(2)
  .refine(([a, b]) => a !== b, "Match pairs two different entity types");

/**
 * Pairs an entity of the first type with one of the second whose `key`
 * attribute has the same value (with no key: the earliest of each). Both then
 * leave, first-type entity first. Up to `capacity` entities of each type wait
 * inside, matched pairs waiting to leave included.
 */
const Match = z
  .object({
    ...base,
    kind: z.literal("match"),
    entityTypes: TwoTypes,
    key: AttributeName.optional(),
    capacity: Capacity.default({ kind: "unbounded" }),
  })
  .strict();

const Part = z
  .object({ entityType: EntityTypeId, quantity: z.number().int().min(1).max(10_000) })
  .strict();

const BillOfMaterials = z
  .array(Part)
  .min(1)
  .max(32)
  .refine(
    (parts) => new Set(parts.map((p) => p.entityType)).size === parts.length,
    "Each entity type appears once in the bill of materials",
  );

/**
 * Collects every part of the bill of materials (`quantity` of each entity
 * type), then replaces them with one entity of `outputEntityType` that keeps
 * them as members, created at the oldest part's creation time. Zero time: put
 * a Service after it for the assembly work. Takes no parts while the
 * assembly it made waits to leave.
 */
const Assemble = z
  .object({
    ...base,
    kind: z.literal("assemble"),
    parts: BillOfMaterials,
    outputEntityType: EntityTypeId,
  })
  .strict();

/**
 * Replaces an entity made by a Batch or an Assemble with the members it was
 * made from, each with its own type, attributes and creation time; the first
 * keeps the resource units the whole held. An entity made of nothing passes
 * as it is. Accepts the next entity once every member has left.
 */
const Unbatch = z.object({ ...base, kind: z.literal("unbatch") }).strict();

/**
 * Zero-time pass-through that sets attributes. Values are set when an entity
 * first reaches it on each visit, so the objects after it (a router choosing
 * by attribute) see them; an entity whose type lacks an attribute keeps going
 * without it.
 */
const Assign = z
  .object({ ...base, kind: z.literal("assign"), assign: z.array(AttributeAssignment).min(1) })
  .strict();

/** Zero-time pass-through that stamps the time an entity passes it, for a Measure end. */
const MeasureStart = z.object({ ...base, kind: z.literal("measureStart") }).strict();

/**
 * Zero-time pass-through that records, for each entity, the time since it
 * last passed any of `starts` (Measure start objects). Entities that passed
 * none are not counted. New entities (batches, assemblies) start unstamped.
 */
const MeasureEnd = z
  .object({
    ...base,
    kind: z.literal("measureEnd"),
    starts: z.array(ObjectId).min(1).max(16),
  })
  .strict();

/**
 * Units that walk to the Service or Seize that takes them at `speed`, along the
 * drawn layout paths (straight where none joins), starting from `home`.
 * Afterwards they walk back home (`return: "home"`) or wait where they worked
 * (`"stay"`).
 */
const Movement = z
  .object({
    home: ObjectId,
    speed: Speed,
    return: z.enum(["home", "stay"]).default("home"),
  })
  .strict();

/** Shared units (operators, forklifts, fixtures) that processors acquire. Not a flow node. */
export const ResourcePool = z
  .object({
    ...base,
    kind: z.literal("resourcePool"),
    capacity: SlotCount,
    schedule: ScheduleId.optional(),
    movement: Movement.optional(),
  })
  .strict();

/**
 * An entity's attribute compared with a value. `<`, `<=`, `>` and `>=` need a
 * number; an entity whose type lacks the attribute never satisfies it.
 */
export const AttributeCondition = z
  .object({
    attribute: AttributeName,
    op: z.enum(["=", "!=", "<", "<=", ">", ">="]),
    value: AttributeValue,
  })
  .strict();
export type AttributeCondition = z.infer<typeof AttributeCondition>;

export const RouterRule = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("condition"),
      cases: z
        .array(z.object({ when: AttributeCondition, to: ObjectId }).strict())
        .min(1)
        .max(64),
      default: ObjectId,
    })
    .strict()
    .describe("The first case whose condition holds picks the target; none holding, `default`."),
  z
    .object({
      kind: z.literal("probability"),
      branches: z
        .array(z.object({ to: ObjectId, weight: z.number().finite().positive() }).strict())
        .min(1),
    })
    .strict(),
  z.object({ kind: z.literal("roundRobin"), to: z.array(ObjectId).min(1) }).strict(),
  z.object({ kind: z.literal("shortestQueue"), to: z.array(ObjectId).min(1) }).strict(),
  z
    .object({ kind: z.literal("external"), to: z.array(ObjectId).min(1) })
    .strict()
    .describe(
      "A decision point for an outside policy: under env.reset / env.step (torvel env) the agent picks the target of each entity; in every other run it routes round-robin.",
    ),
  z
    .object({
      kind: z.literal("byAttribute"),
      attribute: AttributeName,
      cases: z.array(z.object({ equals: AttributeValue, to: ObjectId }).strict()),
      default: ObjectId,
    })
    .strict(),
]);
export type RouterRule = z.infer<typeof RouterRule>;

/**
 * Zero-time decision point. Probability, round-robin, attribute and condition
 * rules pick a target once per entity and wait for that target. Shortest-queue picks, among
 * targets able to accept now, the least loaded (entities inside the target; for
 * a queue, plus those in the station it feeds; ties: listed order). If none can
 * accept, it decides again when one frees up. External rules are chosen by an
 * agent through env.step and route round-robin in ordinary runs.
 */
export const Router = z.object({ ...base, kind: z.literal("router"), rule: RouterRule }).strict();

/** Collects `size` entities into one batch entity of `outputEntityType`. */
export const Batch = z
  .object({
    ...base,
    kind: z.literal("batch"),
    size: z.number().int().min(2),
    outputEntityType: EntityTypeId,
  })
  .strict();

/** Replaces each incoming entity with `count` new entities of `outputEntityType`. */
export const Split = z
  .object({
    ...base,
    kind: z.literal("split"),
    count: z.number().int().min(2),
    outputEntityType: EntityTypeId,
  })
  .strict();

/** Holds each entity for a sampled duration; up to `capacity` at once. */
export const Delay = z
  .object({ ...base, kind: z.literal("delay"), duration: Distribution, capacity: Capacity })
  .strict();

export const Travel = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("time"), time: Distribution }).strict(),
  z.object({ kind: z.literal("distance"), distance: Length, speed: Speed }).strict(),
  /** Follows the layout path `path` at `speed`; its drawn length sets the distance. */
  z.object({ kind: z.literal("path"), path: PathId, speed: Speed }).strict(),
]);
export type Travel = z.infer<typeof Travel>;

/**
 * Moves entities between objects. `capacity` bounds entities in transit.
 * Distance travel takes `distance / speed`; a layout path bound to such a link is
 * only checked against `distance`. Path travel takes the length of the layout
 * path it names, so moving the path's points changes the travel time.
 */
export const TransportLink = z
  .object({ ...base, kind: z.literal("transportLink"), travel: Travel, capacity: Capacity })
  .strict();

/** Storage area: entities stay at least `dwell` (if given) and leave in order of readiness. */
export const Storage = z
  .object({
    ...base,
    kind: z.literal("storage"),
    capacity: Capacity,
    dwell: Distribution.optional(),
  })
  .strict();

export const ModelObject = z.discriminatedUnion("kind", [
  Source,
  Sink,
  Queue,
  Processor,
  ResourcePool,
  Router,
  Batch,
  Split,
  Delay,
  TransportLink,
  Storage,
  Seize,
  Release,
  Gate,
  Match,
  Assemble,
  Unbatch,
  Assign,
  MeasureStart,
  MeasureEnd,
]);
export type ModelObject = z.infer<typeof ModelObject>;
export type ObjectKind = ModelObject["kind"];
export type ObjectOfKind<K extends ObjectKind> = Extract<ModelObject, { kind: K }>;

export const OBJECT_KINDS = [
  "source",
  "sink",
  "queue",
  "processor",
  "resourcePool",
  "router",
  "batch",
  "split",
  "delay",
  "transportLink",
  "storage",
  "seize",
  "release",
  "gate",
  "match",
  "assemble",
  "unbatch",
  "assign",
  "measureStart",
  "measureEnd",
] as const satisfies readonly ObjectKind[];

export const Connection = z.object({ id: ConnectionId, from: ObjectId, to: ObjectId }).strict();
export type Connection = z.infer<typeof Connection>;

// ---------------------------------------------------------------- assumptions

export const AssumptionStatus = z.enum(["measured", "imported", "estimated", "unknown"]);
export type AssumptionStatus = z.infer<typeof AssumptionStatus>;

export const Assumption = z
  .object({
    id: AssumptionId,
    statement: z.string().trim().min(1).max(2000),
    status: AssumptionStatus,
    subject: z.object({ objectId: ObjectId, field: z.string().optional() }).strict().optional(),
    source: z.string().max(500).optional(),
  })
  .strict();
export type Assumption = z.infer<typeof Assumption>;

// ---------------------------------------------------------------- model

export const Model = z
  .object({
    entityTypes: z.array(EntityType).default([]),
    objects: z.array(ModelObject).default([]),
    connections: z.array(Connection).default([]),
    schedules: z.array(Schedule).default([]),
    assumptions: z.array(Assumption).default([]),
  })
  .strict();
export type Model = z.infer<typeof Model>;
