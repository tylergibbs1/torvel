import { z } from "zod";
import { ConditionText, Timing } from "../data/expression.ts";
import { AttributeName, ObjectId } from "../ids.ts";
import { Duration, Length, LengthUnit, Speed } from "../units.ts";
import { base, objectFamily, TIMED } from "./common.ts";

// The conveyor family: belts and the transfer devices between them. Behaviour is in
// docs/simulation-semantics.md, "Conveyors".

/** A distance that may be zero (a gap between items, a station at the belt start). */
export const ConveyorGap = z
  .object({ value: z.number().finite().nonnegative(), unit: LengthUnit })
  .strict();

/** Where a station stands, measured from the belt start, and how long each item stays. */
const station = {
  name: z.string().trim().min(1).max(120).optional(),
  position: ConveyorGap,
  time: Timing,
};

/**
 * How items share the belt. Non-accumulating: all items move together, and the belt stops
 * while its front item waits at the end or a station works. Accumulating: the belt keeps
 * running and items queue one pitch apart behind a stopped item; a station either holds only
 * its item (`stop: "item"`) or halts the belt (`stop: "belt"`).
 */
const BeltBehaviour = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("nonAccumulating"),
      stations: z.array(z.object(station).strict()).max(64).default([]),
    })
    .strict(),
  z
    .object({
      kind: z.literal("accumulating"),
      stations: z
        .array(z.object({ ...station, stop: z.enum(["item", "belt"]).default("item") }).strict())
        .max(64)
        .default([]),
    })
    .strict(),
]);

/**
 * Who enters first when several inputs wait: `firstCome` (longest wait at the end of its
 * input, ties to the input connected first) or `priority` (the first input in `order`).
 */
export const MergeRule = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("firstCome") }).strict(),
  z.object({ kind: z.literal("priority"), order: z.array(ObjectId).min(1).max(64) }).strict(),
]);
export type MergeRule = z.infer<typeof MergeRule>;

/** Which output an item takes, decided once per item. */
export const DivertRule = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("roundRobin"), to: z.array(ObjectId).min(2).max(64) }).strict(),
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
    .describe("The first case whose `when` holds (docs/expressions.md) picks the output."),
  z
    .object({
      kind: z.literal("destination"),
      /** A text attribute holding the id of the object the item is bound for. */
      attribute: AttributeName,
      to: z.array(ObjectId).min(1).max(64),
      default: ObjectId,
    })
    .strict()
    .describe(
      "Takes the first output in `to` from which the object named by the item's `attribute` can be reached, else `default`.",
    ),
]);
export type DivertRule = z.infer<typeof DivertRule>;

const firstCome = { kind: "firstCome" as const };

/**
 * A belt. `length` is metres, or `"drawn"` for the length of the layout belt drawn for it.
 * Items are `itemLength` long and keep at least `gap` between them.
 */
const Conveyor = z
  .object({
    ...base,
    kind: z.literal("conveyor"),
    length: z.union([Length, z.literal("drawn")]),
    speed: Speed,
    itemLength: Length.default({ value: 0.5, unit: "m" }),
    gap: ConveyorGap.default({ value: 0.1, unit: "m" }),
    belt: BeltBehaviour.default({ kind: "accumulating", stations: [] }),
    merge: MergeRule.default(firstCome),
    divert: DivertRule.optional(),
  })
  .strict();

/**
 * A device between belts holding one item: a `rightAngle` transfer or a `turntable`, which
 * turns back after each turned item. An item listed in `straight` (its input and output)
 * takes `passTime`; any other takes `turnTime`.
 */
const Transfer = z
  .object({
    ...base,
    kind: z.literal("transfer"),
    device: z.enum(["rightAngle", "turntable"]),
    passTime: Duration,
    turnTime: Duration,
    straight: z
      .array(z.object({ from: ObjectId, to: ObjectId }).strict())
      .max(64)
      .default([]),
    merge: MergeRule.default(firstCome),
    divert: DivertRule.optional(),
  })
  .strict();

export const CONVEYOR_FAMILY = objectFamily({
  objects: [Conveyor, Transfer],
  labels: {
    conveyor: {
      label: "Conveyor",
      summary: "A belt of a length and speed; items keep their spacing and may accumulate.",
      aliases: ["conveyor", "belt", "conveyor belt"],
      basis: {
        kind: "precedent",
        source:
          "General material-handling term; SIMAN conveyors (accumulating and non-accumulating); JaamSim EntityConveyor",
      },
    },
    transfer: {
      label: "Transfer",
      summary: "A junction where belts meet: merges inputs and diverts items between belts.",
      aliases: ["transfer", "turntable", "transfer unit", "right angle transfer"],
      basis: {
        kind: "precedent",
        source: "General material-handling terms (right-angle transfer, turntable)",
      },
    },
  },
  metrics: { conveyor: TIMED, transfer: TIMED },
});
