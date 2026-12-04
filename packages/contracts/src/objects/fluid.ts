import { z } from "zod";
import { ExpressionText } from "../data/expression.ts";
import { AttributeName, ObjectId } from "../ids.ts";
import type { ObjectMetric } from "../metric-info.ts";
import { MS_PER_TIME_UNIT, type TimeUnit } from "../units.ts";
import { base, objectFamily, TIMED } from "./common.ts";

// The fluid family: tanks, pipes and valves, and the blocks that turn bulk into entities and
// back. Behaviour is in docs/simulation-semantics.md, "Fluid and bulk".

/** Units of an amount: volume (L, m3) or mass (kg, t). One network uses one dimension. */
export const AmountUnit = z.enum(["L", "m3", "kg", "t"]);
export type AmountUnit = z.infer<typeof AmountUnit>;

export type AmountDimension = "volume" | "mass";

/** Base units (litres or kilograms) per unit, and the dimension each unit measures. */
export const AMOUNT_UNITS: Readonly<
  Record<AmountUnit, { readonly base: number; readonly dimension: AmountDimension }>
> = {
  L: { base: 1, dimension: "volume" },
  m3: { base: 1000, dimension: "volume" },
  kg: { base: 1, dimension: "mass" },
  t: { base: 1000, dimension: "mass" },
};

export const Amount = z
  .object({ value: z.number().finite().nonnegative(), unit: AmountUnit })
  .strict();
export type Amount = z.infer<typeof Amount>;

export const PositiveAmount = z
  .object({ value: z.number().finite().positive(), unit: AmountUnit })
  .strict();

export const FlowRateUnit = z.enum([
  "L/s",
  "L/min",
  "L/h",
  "m3/min",
  "m3/h",
  "kg/s",
  "kg/min",
  "kg/h",
  "t/h",
]);
export type FlowRateUnit = z.infer<typeof FlowRateUnit>;

/** The amount and time unit each rate unit divides. */
const FLOW_RATE_UNITS: Readonly<
  Record<FlowRateUnit, { readonly amount: AmountUnit; readonly per: TimeUnit }>
> = {
  "L/s": { amount: "L", per: "s" },
  "L/min": { amount: "L", per: "min" },
  "L/h": { amount: "L", per: "h" },
  "m3/min": { amount: "m3", per: "min" },
  "m3/h": { amount: "m3", per: "h" },
  "kg/s": { amount: "kg", per: "s" },
  "kg/min": { amount: "kg", per: "min" },
  "kg/h": { amount: "kg", per: "h" },
  "t/h": { amount: "t", per: "h" },
};

export const FlowRate = z
  .object({ value: z.number().finite().positive(), unit: FlowRateUnit })
  .strict();
export type FlowRate = z.infer<typeof FlowRate>;

/** An amount in base units (litres or kilograms). */
export const baseAmount = (a: Amount): number => a.value * AMOUNT_UNITS[a.unit].base;

/** A rate in base units per millisecond. */
export function baseRatePerMs(r: FlowRate): number {
  const u = FLOW_RATE_UNITS[r.unit];
  return (r.value * AMOUNT_UNITS[u.amount].base) / MS_PER_TIME_UNIT[u.per];
}

export const amountDimension = (unit: AmountUnit): AmountDimension => AMOUNT_UNITS[unit].dimension;

export const rateDimension = (unit: FlowRateUnit): AmountDimension =>
  AMOUNT_UNITS[FLOW_RATE_UNITS[unit].amount].dimension;

/** The name of a product, such as "water" or "grade A". */
export const ProductName = z.string().trim().min(1).max(60);
export type ProductName = z.infer<typeof ProductName>;

/** How far a valve is open: 0 shut, 1 fully open. */
export const ValveOpening = z.number().finite().min(0).max(1);

/** A valve's new opening, set when a threshold fires. */
const ValveAction = z.object({ valve: ObjectId, opening: ValveOpening }).strict();

const actions = z.array(ValveAction).max(16).default([]);
const thresholdName = z.string().trim().min(1).max(120).optional();

/**
 * A level a tank reports when it crosses it: `high` on the way up, `low` on the way down,
 * `full` at capacity, `empty` at zero. Its actions set valve openings at that instant.
 */
export const TankThreshold = z.discriminatedUnion("kind", [
  z
    .object({ kind: z.literal("high"), name: thresholdName, level: PositiveAmount, actions })
    .strict(),
  z
    .object({ kind: z.literal("low"), name: thresholdName, level: PositiveAmount, actions })
    .strict(),
  z.object({ kind: z.literal("full"), name: thresholdName, actions }).strict(),
  z.object({ kind: z.literal("empty"), name: thresholdName, actions }).strict(),
]);
export type TankThreshold = z.infer<typeof TankThreshold>;

/** Share of rate given first: connections through a higher-priority pipe or valve go first. */
export const Priority = z.number().int().min(-100).max(100);

const Tank = z
  .object({
    ...base,
    kind: z.literal("tank"),
    capacity: PositiveAmount,
    initial: Amount.optional().describe("Start content; empty if left out."),
    product: ProductName.optional().describe("Product of the start content."),
    thresholds: z.array(TankThreshold).max(32).default([]),
  })
  .strict();

/**
 * A pipe. With `line`, it is always full: what enters pushes the same amount out of the far
 * end, so product batches travel along it (plug flow).
 */
const Pipe = z
  .object({
    ...base,
    kind: z.literal("pipe"),
    maxRate: FlowRate,
    priority: Priority.default(0),
    line: z
      .object({ volume: PositiveAmount, product: ProductName })
      .strict()
      .optional()
      .describe("Starts full of this product; empty if left out."),
  })
  .strict();

/** How open a valve is: `fixed` (changed only by tank thresholds) or an expression. */
const ValveControl = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("fixed"), opening: ValveOpening }).strict(),
  z
    .object({ kind: z.literal("expression"), expr: ExpressionText })
    .strict()
    .describe("0 to 1, no entity (docs/expressions.md); read when rates change."),
]);

const Valve = z
  .object({
    ...base,
    kind: z.literal("valve"),
    maxRate: FlowRate,
    priority: Priority.default(0),
    control: ValveControl.default({ kind: "fixed", opening: 1 }),
  })
  .strict();

const BulkSupply = z
  .object({
    ...base,
    kind: z.literal("bulkSupply"),
    product: ProductName,
    rate: FlowRate.optional().describe("Unlimited if left out."),
  })
  .strict();

const BulkDrain = z
  .object({
    ...base,
    kind: z.literal("bulkDrain"),
    rate: FlowRate.optional().describe("Unlimited if left out."),
  })
  .strict();

const Blender = z
  .object({
    ...base,
    kind: z.literal("blender"),
    product: ProductName,
    recipe: z
      .array(z.object({ input: ObjectId, parts: z.number().finite().positive() }).strict())
      .min(2)
      .max(16)
      .describe("Parts per input pipe or valve."),
    maxRate: FlowRate.optional(),
  })
  .strict();

/** Fills one entity at a time with `amount`, drawn from its fluid inputs. */
const Filler = z
  .object({
    ...base,
    kind: z.literal("filler"),
    amount: PositiveAmount,
    rate: FlowRate,
    amountAttribute: AttributeName.optional().describe("Set to the amount filled."),
    productAttribute: AttributeName.optional().describe("Set to the product filled."),
  })
  .strict();

/** How much each entity brings: a fixed amount or a number attribute in `unit`. */
const DischargeAmount = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("fixed"), amount: PositiveAmount }).strict(),
  z.object({ kind: z.literal("attribute"), attribute: AttributeName, unit: AmountUnit }).strict(),
]);

/** Empties one entity at a time into its fluid outputs. */
const Discharger = z
  .object({
    ...base,
    kind: z.literal("discharger"),
    amount: DischargeAmount,
    rate: FlowRate,
    product: ProductName,
  })
  .strict();

const AMOUNTS: readonly ObjectMetric[] = ["amountIn", "amountOut"];
const TANK_METRICS: readonly ObjectMetric[] = [...AMOUNTS, "levelMean"];
const STATION_METRICS: readonly ObjectMetric[] = [...TIMED, ...AMOUNTS];

export const FLUID_FAMILY = objectFamily({
  objects: [BulkSupply, Tank, Pipe, Valve, Blender, BulkDrain, Filler, Discharger],
  labels: {
    bulkSupply: {
      label: "Bulk supply",
      summary: "Supplies one fluid product without limit, up to an optional rate.",
      aliases: ["bulk supply", "supply", "fluid source", "bulk source"],
      basis: {
        kind: "precedent",
        source:
          "Plain English for where bulk material comes from; source and sink from network-flow theory",
      },
    },
    tank: {
      label: "Tank",
      summary: "Holds fluid up to a capacity; its levels can switch valves.",
      aliases: ["tank", "silo", "vessel", "buffer tank"],
      basis: { kind: "precedent", source: "General process-engineering term (storage tank, silo)" },
    },
    pipe: {
      label: "Pipe",
      summary: "Carries fluid between two objects up to a rate; may hold product batches.",
      aliases: ["pipe", "pipeline", "line"],
      basis: { kind: "precedent", source: "General process-engineering term" },
    },
    valve: {
      label: "Valve",
      summary: "A pipe whose opening is set by tank levels or by an expression.",
      aliases: ["valve", "control valve"],
      basis: { kind: "precedent", source: "General process-engineering term" },
    },
    blender: {
      label: "Blender",
      summary: "Mixes its inputs in fixed parts into one product.",
      aliases: ["blender", "mixer", "in-line blender", "recipe"],
      basis: { kind: "precedent", source: "Process-industry term for in-line ratio blending" },
    },
    bulkDrain: {
      label: "Bulk drain",
      summary: "Takes any fluid without limit, up to an optional rate.",
      aliases: ["bulk drain", "drain", "fluid sink", "bulk sink"],
      basis: { kind: "precedent", source: "Plain English for where bulk material leaves" },
    },
    filler: {
      label: "Filler",
      summary: "Fills each entity with an amount drawn from its fluid inputs.",
      aliases: ["filler", "filling station", "bagging", "fill container", "bulk to entity"],
      basis: { kind: "precedent", source: "Packaging-line term for a filling machine" },
    },
    discharger: {
      label: "Discharger",
      summary: "Empties each entity's amount into its fluid outputs.",
      aliases: ["discharger", "discharge station", "empty container", "entity to bulk"],
      basis: { kind: "precedent", source: "Bulk-handling term (bulk bag discharger)" },
    },
  },
  metrics: {
    bulkSupply: AMOUNTS,
    tank: TANK_METRICS,
    pipe: AMOUNTS,
    valve: AMOUNTS,
    blender: AMOUNTS,
    bulkDrain: AMOUNTS,
    filler: STATION_METRICS,
    discharger: STATION_METRICS,
  },
});

/** Kinds that only carry fluid: they take no entities and are not part of the entity flow. */
const FLUID_ONLY_KINDS = ["bulkSupply", "tank", "pipe", "valve", "blender", "bulkDrain"] as const;
export type FluidOnlyKind = (typeof FLUID_ONLY_KINDS)[number];

/** Kinds that pass fluid through without holding it: one end of every fluid connection. */
const CONDUIT_KINDS = ["pipe", "valve"] as const;
export type ConduitKind = (typeof CONDUIT_KINDS)[number];

/** Every kind that takes part in a fluid network. */
export type FluidKind = FluidOnlyKind | "filler" | "discharger";

const fluidOnly: ReadonlySet<string> = new Set(FLUID_ONLY_KINDS);
const fluid: ReadonlySet<string> = new Set([...FLUID_ONLY_KINDS, "filler", "discharger"]);
const conduits: ReadonlySet<string> = new Set(CONDUIT_KINDS);

/** Ask this instead of naming kinds: the object carries only fluid, never entities. */
export const isFluidOnly = (o: { readonly kind: string }): boolean => fluidOnly.has(o.kind);
export const isFluidKind = (kind: string): kind is FluidKind => fluid.has(kind);
export const isConduitKind = (kind: string): kind is ConduitKind => conduits.has(kind);
