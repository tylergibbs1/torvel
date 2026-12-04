import { z } from "zod";
import { ExpressionText } from "../data/expression.ts";
import { Distribution } from "../distribution.ts";
import { AttributeName, ColumnName, ObjectId, TableId } from "../ids.ts";
import type { ObjectMetric } from "../metric-info.ts";
import { AngularSpeed, Duration, Length, Speed } from "../units.ts";
import { base, objectFamily, PriorityRule, TIMED } from "./common.ts";

// The storage family: racks and floor storage with put-away and pick rules, order picking
// tours, bridge and gantry cranes, jib cranes and lifts. Behaviour is in docs/simulation-semantics.md, "Storage and
// lifting".

const count = (max: number) => z.number().int().min(1).max(max);

/**
 * Rack faces on both sides of each aisle: `bays` along it, `levels` up, `slotsPerBay` across each
 * bay on each level. A slot holds one load, or two one behind the other when `deep: "double"`.
 */
export const RackFaces = z
  .object({
    kind: z.literal("rack"),
    aisles: count(50),
    bays: count(200),
    levels: count(30),
    slotsPerBay: count(10).default(1),
    deep: z.enum(["single", "double"]).default("single"),
    bayWidth: Length,
    levelHeight: Length,
    aisleWidth: Length,
    /** Depth of one rack face, front to back. */
    faceDepth: Length,
  })
  .strict();

/** Lanes on the floor on both sides of each aisle, each `laneDepth` loads deep and `stack` high. */
export const FloorLanes = z
  .object({
    kind: z.literal("floor"),
    aisles: count(50),
    lanes: count(200),
    laneDepth: count(50),
    stack: count(10).default(1),
    laneWidth: Length,
    aisleWidth: Length,
    /** Floor depth one load takes in its lane. */
    loadDepth: Length,
  })
  .strict();

export const RackStructure = z.discriminatedUnion("kind", [RackFaces, FloorLanes]);
export type RackStructure = z.infer<typeof RackStructure>;

/**
 * The units that store and retrieve (stacker cranes, reach trucks). Each trip starts or ends at
 * the I/O point; horizontal and vertical travel overlap (`simultaneous`) or follow (`sequential`).
 */
export const RackHandling = z
  .object({
    units: count(50).default(1),
    horizontal: Speed,
    vertical: Speed,
    motion: z.enum(["simultaneous", "sequential"]).default("simultaneous"),
    handleTime: Duration.default({ value: 0, unit: "s" }),
  })
  .strict();
export type RackHandling = z.infer<typeof RackHandling>;

const Share = z.number().finite().positive().max(1);
const AisleRange = z.object({ from: count(50), to: count(50) }).strict();
const LevelRange = z.object({ from: count(30), to: count(30) }).strict();

/** Which free slot a load entering the rack takes. */
export const PutAwayRule = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("nearest") }).strict(),
  z.object({ kind: z.literal("random") }).strict(),
  z
    .object({
      kind: z.literal("class"),
      /** A text attribute naming the load's class. */
      attribute: AttributeName,
      classes: z
        .array(z.object({ value: z.string().min(1).max(120), share: Share }).strict())
        .min(1)
        .max(26),
    })
    .strict()
    .describe(
      "Slots nearest the I/O point go to the first class listed, by each class's share (ABC).",
    ),
  z
    .object({
      kind: z.literal("zone"),
      /** A text attribute naming the load's zone. */
      attribute: AttributeName,
      zones: z
        .array(
          z
            .object({
              value: z.string().min(1).max(120),
              aisles: AisleRange,
              levels: LevelRange.optional(),
            })
            .strict(),
        )
        .min(1)
        .max(64),
    })
    .strict(),
  z
    .object({ kind: z.literal("expression"), expr: ExpressionText })
    .strict()
    .describe("A slot number per load (docs/expressions.md), 1 = first in address order."),
]);
export type PutAwayRule = z.infer<typeof PutAwayRule>;

/** Which stored load a retrieval takes. */
const PickRule = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("fifo") }).strict(),
  z.object({ kind: z.literal("lifo") }).strict(),
  z.object({ kind: z.literal("nearest") }).strict(),
  z.object({ kind: z.literal("attribute"), ...PriorityRule.shape }).strict(),
]);

/** A rack or floor store with addressed slots, served by its own handling units. */
const Rack = z
  .object({
    ...base,
    kind: z.literal("rack"),
    structure: RackStructure,
    handling: RackHandling,
    putAway: PutAwayRule.default({ kind: "nearest" }),
    pick: PickRule.default({ kind: "fifo" }),
    blocked: z
      .enum(["wait", "relocate"])
      .default("wait")
      .describe(
        "A load behind others in its slot: wait until they leave (only front loads are picked), or relocate them to the nearest free slot first.",
      ),
    /** Least time a load stays stored before it may be retrieved. */
    dwell: Distribution.optional(),
  })
  .strict()
  .superRefine((r, ctx) => {
    const rule = r.putAway;
    if (rule.kind === "class") {
      const total = rule.classes.reduce((s, c) => s + c.share, 0);
      if (Math.abs(total - 1) > 1e-9)
        ctx.addIssue({
          code: "custom",
          message: `class shares must add up to 1 (they add up to ${total})`,
          path: ["putAway", "classes"],
        });
    }
    if (rule.kind === "zone")
      rule.zones.forEach((z, i) => {
        const bad = (from: number, to: number, max: number) => from > to || to > max;
        if (bad(z.aisles.from, z.aisles.to, r.structure.aisles))
          ctx.addIssue({
            code: "custom",
            message: `zone aisles must run from a lower to a higher aisle within 1..${r.structure.aisles}`,
            path: ["putAway", "zones", i, "aisles"],
          });
        const levels = r.structure.kind === "rack" ? r.structure.levels : 1;
        if (z.levels && bad(z.levels.from, z.levels.to, levels))
          ctx.addIssue({
            code: "custom",
            message: `zone levels must run from a lower to a higher level within 1..${levels}`,
            path: ["putAway", "zones", i, "levels"],
          });
      });
  });

/** How orders are grouped into one tour. */
export const PickBatch = z
  .object({ size: count(100).default(1), maxWait: Duration.optional() })
  .strict();

/**
 * Orders (entities) picked on the aisles of `rack`: each order's lines are the rows of
 * `lines.table` whose `order` cell equals the order's `orderAttribute`, picked at (`aisle`, `bay`).
 */
export const PickTour = z
  .object({
    ...base,
    kind: z.literal("pickTour"),
    rack: ObjectId,
    orderAttribute: AttributeName,
    lines: z
      .object({ table: TableId, order: ColumnName, aisle: ColumnName, bay: ColumnName })
      .strict(),
    routing: z.enum(["sShape", "largestGap", "nearestNeighbour"]).default("sShape"),
    batch: PickBatch.default({ size: 1 }),
    pickers: count(100).default(1),
    speed: Speed,
    pickTime: Duration.default({ value: 0, unit: "s" }),
    setupTime: Duration.default({ value: 0, unit: "s" }),
  })
  .strict();

/**
 * Bridge cranes on one runway: the crane's placed rectangle, its width the runway and its depth
 * the span. Two cranes keep `clearance` between their bridges. `support` says how the bridge is
 * carried: on an overhead runway, or on legs running on floor rails (a gantry crane); both move
 * the same way.
 */
const Crane = z
  .object({
    ...base,
    kind: z.literal("crane"),
    support: z.enum(["overhead", "gantry"]).default("overhead"),
    cranes: z.number().int().min(1).max(2).default(1),
    bridge: Speed,
    trolley: Speed,
    hoist: Speed,
    /** How far the hook is lowered and raised at each pick and drop. */
    lift: Length,
    motion: z.enum(["simultaneous", "sequential"]).default("simultaneous"),
    clearance: Length.default({ value: 2, unit: "m" }),
  })
  .strict();

/** How a jib's hook moves in and out along its arm. */
const JibReach = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("trolley"), speed: Speed }).strict(),
  z
    .object({ kind: z.literal("luff"), speed: AngularSpeed, boom: Length })
    .strict()
    .describe(
      "The boom tilts at `speed`; the hook hangs boom × cos(angle above horizontal) from the mast.",
    ),
]);

/**
 * A jib crane with its mast at the middle of its placed rectangle, reaching half the shorter
 * side: the arm slews round the mast, the hook moves in and out, and hoists at each pick and drop.
 */
const Jib = z
  .object({
    ...base,
    kind: z.literal("jib"),
    slew: AngularSpeed,
    reach: JibReach,
    hoist: Speed,
    /** How far the hook is lowered and raised at each pick and drop. */
    lift: Length,
    motion: z.enum(["simultaneous", "sequential"]).default("simultaneous"),
  })
  .strict();

/** A cabin of `cabin` loads carrying loads to the level of the object the lift feeds. */
export const Lift = z
  .object({
    ...base,
    kind: z.literal("lift"),
    cabin: count(100).default(1),
    speed: Speed,
    doorTime: Duration.default({ value: 0, unit: "s" }),
  })
  .strict();

/** Units an object of this family runs, reported as utilization and travel share. */
const UNITS: readonly ObjectMetric[] = [...TIMED, "utilizationCalendar", "travelShare"];

export const STORAGE_FAMILY = objectFamily({
  objects: [Rack, PickTour, Crane, Jib, Lift],
  labels: {
    rack: {
      label: "Rack",
      summary: "Stores loads in addressed slots, with put-away and pick rules and handling units.",
      aliases: ["rack", "racking", "pallet rack", "warehouse", "slots", "floor storage", "lanes"],
      basis: {
        kind: "precedent",
        source:
          "General warehousing terms (pallet rack, bay, level, slot, lane storage); Tompkins et al., Facilities Planning",
      },
    },
    pickTour: {
      label: "Order Picking",
      summary: "Picks order lines from a rack's aisles along a routed tour.",
      aliases: ["order picking", "picking", "pick tour", "picker", "pick list"],
      basis: {
        kind: "precedent",
        source:
          "Order picking and pick tours: de Koster, Le-Duc and Roodbergen (2007), Design and control of warehouse order picking",
      },
    },
    crane: {
      label: "Crane",
      summary: "An overhead bridge crane on a runway that moves loads between points.",
      aliases: ["crane", "bridge crane", "overhead crane", "gantry"],
      basis: {
        kind: "precedent",
        source: "General material-handling term (overhead bridge crane: bridge, trolley, hoist)",
      },
    },
    jib: {
      label: "Jib Crane",
      summary: "A crane on a slewing arm about a fixed post that moves loads within its reach.",
      aliases: ["jib", "jib crane", "slewing crane", "luffing crane", "pillar crane", "wall crane"],
      basis: {
        kind: "precedent",
        source:
          "General material-handling term (jib crane: mast, slewing arm, trolley or luffing boom, hoist)",
      },
    },
    lift: {
      label: "Lift",
      summary: "Carries entities between floor levels in a cabin.",
      aliases: ["lift", "elevator", "vertical lift", "hoist"],
      basis: { kind: "precedent", source: "Plain English for a cabin moving loads between floors" },
    },
  },
  metrics: { rack: UNITS, pickTour: UNITS, crane: UNITS, jib: UNITS, lift: UNITS },
});
