import { z } from "zod";
import { Capacity, SlotCount } from "./capacity.ts";
import { Distribution } from "./distribution.ts";
import {
  AssumptionId,
  AttributeName,
  ConnectionId,
  EntityTypeId,
  ObjectId,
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

/** One working interval inside the repeating cycle: `[start, end)` measured from cycle start. */
export const Shift = z.object({ start: Duration, end: PositiveDuration }).strict();
export type Shift = z.infer<typeof Shift>;

/**
 * A repeating shift calendar. Outside its shifts an object starts no new work;
 * work already in progress finishes (shifts are non-preemptive).
 */
export const Schedule = z
  .object({
    id: ScheduleId,
    name: Name,
    cycle: PositiveDuration,
    shifts: z.array(Shift).min(1),
  })
  .strict();
export type Schedule = z.infer<typeof Schedule>;

/**
 * Random breakdowns. The failure clock runs in calendar time from the previous
 * repair. A failure preempts processing; after repair each interrupted item
 * resumes with its remaining time (`preemption: "resume"`, the only policy).
 * Resources held by interrupted items stay held while the station is down.
 */
export const Downtime = z
  .object({
    timeBetweenFailures: Distribution,
    timeToRepair: Distribution,
    preemption: z.literal("resume").default("resume"),
  })
  .strict();
export type Downtime = z.infer<typeof Downtime>;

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
 * If the downstream object cannot accept, the source holds the entity and the
 * next interarrival time is sampled only after it leaves (arrivals pause).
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

/** Buffer. Holds entities until downstream accepts them. */
export const Queue = z
  .object({
    ...base,
    kind: z.literal("queue"),
    capacity: Capacity,
    discipline: z.enum(["fifo", "lifo"]).default("fifo"),
  })
  .strict();

export const ResourceRequirement = z
  .object({ pool: ObjectId, quantity: z.number().int().min(1) })
  .strict();
export type ResourceRequirement = z.infer<typeof ResourceRequirement>;

/**
 * Station with `capacity` parallel slots. An entity is accepted only when a
 * slot is free and every required resource is available; all resources are
 * acquired atomically and released when processing ends. A finished entity
 * keeps its slot (blocked) until downstream accepts it.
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
  })
  .strict();

/** Shared units (operators, forklifts, fixtures) that processors acquire. Not a flow node. */
export const ResourcePool = z
  .object({
    ...base,
    kind: z.literal("resourcePool"),
    capacity: SlotCount,
    schedule: ScheduleId.optional(),
  })
  .strict();

export const RouterRule = z.discriminatedUnion("kind", [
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
 * Zero-time decision point. Probability, round-robin and attribute rules pick a
 * target once per entity and wait for that target. Shortest-queue picks, among
 * targets able to accept now, the least loaded (entities inside the target; for
 * a queue, plus those in the station it feeds; ties: listed order). If none can
 * accept, it decides again when one frees up.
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
]);
export type Travel = z.infer<typeof Travel>;

/**
 * Moves entities between objects. `capacity` bounds entities in transit.
 * Distance-based travel takes `distance / speed`; a layout path bound to the
 * link is checked against `distance` but never changes it silently.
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
