import { z } from "zod";
import { Capacity, QueueCapacity, SlotCount } from "../capacity.ts";
import { ConditionText, Timing } from "../data/expression.ts";
import { Distribution } from "../distribution.ts";
import { STATE_FRACTION_METRICS } from "../experiment-terms.ts";
import { AttributeName, EntityTypeId, ObjectId, ScheduleId } from "../ids.ts";
import { Duration, PositiveDuration } from "../units.ts";
import {
  AttributeAssignment,
  AttributeValue,
  base,
  FAMILIAR_NAME,
  FLOW,
  HOLDS,
  objectFamily,
  PriorityRule,
  ResourceRequirement,
  TIMED,
} from "./common.ts";

// The process family: objects entities flow through, from arrival to exit.

/**
 * Creates entities: the first at `startAt`, then one per `interarrival` sample.
 * `whenBlocked` says what happens while the downstream object refuses:
 * `queueAtSource` keeps arriving on schedule and lines entities up inside the
 * source, in order; `pauseArrivals` holds the one entity
 * and samples the next interarrival time only after it leaves, so the arrival
 * rate drops below the configured one.
 */
const Source = z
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
const Sink = z
  .object({
    ...base,
    kind: z.literal("sink"),
    disposition: z.enum(["completed", "scrapped"]).default("completed"),
  })
  .strict();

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
const Queue = z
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

/** Holds each entity for a sampled duration; up to `capacity` at once. */
const Delay = z
  .object({ ...base, kind: z.literal("delay"), duration: Timing, capacity: Capacity })
  .strict();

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
const Downtime = z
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
    processTime: Timing,
    resources: z.array(ResourceRequirement).default([]),
    schedule: ScheduleId.optional(),
    downtime: Downtime.optional(),
    maintenance: Maintenance.optional(),
    setup: SetupRule.optional(),
    releaseOn: z.enum(["exit", "processEnd"]).default("exit"),
    resourcePriority: PriorityRule.optional(),
  })
  .strict();

export const RouterRule = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("condition"),
      cases: z
        .array(z.object({ when: ConditionText, to: ObjectId }).strict())
        .min(1)
        .max(64),
      default: ObjectId,
    })
    .strict()
    .describe(
      "The first case whose condition holds picks the target; none holding, `default`. `when` is a condition expression (docs/expressions.md) such as `weight > 10 and rush = 1`; the older { attribute, op, value } form is read as `attribute op value`.",
    ),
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
const Router = z.object({ ...base, kind: z.literal("router"), rule: RouterRule }).strict();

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

export const PROCESS_FAMILY = objectFamily({
  objects: [
    Source,
    Sink,
    Queue,
    Delay,
    Processor,
    Router,
    Gate,
    Batch,
    Split,
    Match,
    Assemble,
    Unbatch,
    Assign,
    MeasureStart,
    MeasureEnd,
  ],
  labels: {
    source: {
      label: "Source",
      summary: "Creates entities of one type, one per sampled interarrival time.",
      aliases: ["source"],
      basis: {
        kind: "precedent",
        source: "Source/sink of network-flow theory; JaamSim EntityGenerator",
      },
    },
    sink: {
      label: "Sink",
      summary: "Removes entities from the model and counts them as completed.",
      aliases: ["sink", "exit"],
      basis: {
        kind: "precedent",
        source: "Source/sink of network-flow theory; JaamSim EntitySink",
      },
    },
    queue: {
      label: "Queue",
      summary:
        "A buffer that holds entities until the next object takes them; blocks or drops when full.",
      aliases: ["queue", "buffer"],
      basis: {
        kind: "precedent",
        source: "Queueing theory; GPSS QUEUE, SIMAN QUEUE, JaamSim Queue",
      },
    },
    delay: {
      label: "Delay",
      summary: "Holds each entity for a time, with any number at once.",
      aliases: ["delay"],
      basis: { kind: "precedent", source: "SIMAN DELAY; JaamSim EntityDelay; SimPy timeout" },
    },
    processor: {
      label: "Service",
      summary:
        "Works on entities in its slots for a sampled time, with failures, setups and shifts.",
      aliases: ["service", "processor"],
      basis: {
        kind: "precedent",
        source: "Queueing theory service station; GPSS/SIMAN SEIZE-RELEASE; JaamSim Server",
      },
    },
    router: {
      label: "Select Output",
      summary:
        "Sends each entity to one of its outputs by probability, attribute, condition or rule.",
      aliases: ["selectoutput", "select output", "router"],
      basis: FAMILIAR_NAME,
    },
    gate: {
      label: "Gate",
      summary: "Lets entities through only while open, by a schedule or a takt.",
      aliases: ["gate", "hold", "takt"],
      basis: { kind: "precedent", source: "GPSS (1961) GATE, JaamSim EntityGate" },
    },
    batch: {
      label: "Batch",
      summary: "Collects a number of entities into one batch entity.",
      aliases: ["batch"],
      basis: {
        kind: "precedent",
        source: "SIMAN BATCH/GROUP; Ciw batching; batch arrivals in queueing theory",
      },
    },
    split: {
      label: "Split",
      summary: "Replaces each entity with a number of new entities of another type.",
      aliases: ["split", "copies"],
      basis: { kind: "precedent", source: "GPSS SPLIT, SIMAN SPLIT" },
    },
    match: {
      label: "Match",
      summary: "Pairs an entity of one type with one of another by an equal key; both then leave.",
      aliases: ["match", "pair"],
      basis: { kind: "precedent", source: "GPSS (1961) MATCH, SIMAN MATCH" },
    },
    assemble: {
      label: "Assemble",
      summary: "Combines parts from several inputs, by a bill of materials, into one new entity.",
      aliases: ["assemble", "assembly", "combine", "bom"],
      basis: { kind: "precedent", source: "GPSS (1961) ASSEMBLE; bill of materials (APICS)" },
    },
    unbatch: {
      label: "Unbatch",
      summary: "Replaces a batched or assembled entity with the members it was made from.",
      aliases: ["unbatch", "separate", "disassemble"],
      basis: {
        kind: "precedent",
        source: "SIMAN SEPARATE (split existing batch); batch/unbatch in batch-process scheduling",
      },
    },
    assign: {
      label: "Assign",
      summary: "Sets attributes of each entity that passes.",
      aliases: ["assign", "set attribute", "set"],
      basis: { kind: "precedent", source: "SIMAN ASSIGN, GPSS (1961) ASSIGN, JaamSim Assign" },
    },
    measureStart: {
      label: "Measure start",
      summary: "Marks the start of a stretch whose time is measured at a Measure end.",
      aliases: ["measure start", "time start", "timer start", "mark"],
      basis: { kind: "precedent", source: "GPSS (1961) MARK, SIMAN MARK and TALLY interval" },
    },
    measureEnd: {
      label: "Measure end",
      summary: "Records the time since an entity passed its Measure start.",
      aliases: ["measure end", "time end", "timer end", "tally"],
      basis: {
        kind: "precedent",
        source: "GPSS (1961) TABULATE of an M1 interval, SIMAN TALLY",
      },
    },
  },
  metrics: {
    source: ["exited"],
    sink: ["entered"],
    queue: [...TIMED, "dropped", "timedOut"],
    delay: TIMED,
    processor: [
      ...TIMED,
      "utilizationCalendar",
      "utilizationScheduledAvailable",
      ...Object.values(STATE_FRACTION_METRICS),
    ],
    router: FLOW,
    gate: FLOW,
    batch: HOLDS,
    split: HOLDS,
    match: TIMED,
    assemble: HOLDS,
    unbatch: HOLDS,
    assign: FLOW,
    measureStart: FLOW,
    measureEnd: [...FLOW, "measuredMean"],
  },
});
