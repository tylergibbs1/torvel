import { z } from "zod";

const SLUG = /^[a-z][a-z0-9_]{0,63}$/;
const slug = (what: string) =>
  z
    .string()
    .regex(
      SLUG,
      `${what} must be a lowercase slug: a letter, then letters, digits or "_" (max 64 chars)`,
    );

/** Stable identifier of a model object (source, processor, pool, ...). Never reused. */
export const ObjectId = slug("Object id").brand<"ObjectId">();
export type ObjectId = z.infer<typeof ObjectId>;

export const ConnectionId = slug("Connection id").brand<"ConnectionId">();
export type ConnectionId = z.infer<typeof ConnectionId>;

export const EntityTypeId = slug("Entity type id").brand<"EntityTypeId">();
export type EntityTypeId = z.infer<typeof EntityTypeId>;

export const ScheduleId = slug("Schedule id").brand<"ScheduleId">();
export type ScheduleId = z.infer<typeof ScheduleId>;

export const AssumptionId = slug("Assumption id").brand<"AssumptionId">();
export type AssumptionId = z.infer<typeof AssumptionId>;

export const PathId = slug("Path id").brand<"PathId">();
export type PathId = z.infer<typeof PathId>;

/** `baseline` is reserved for the unpatched model, so alternatives cannot use it. */
export const ScenarioId = slug("Scenario id")
  .refine((s) => s !== "baseline", { message: '"baseline" is reserved for the base model' })
  .brand<"ScenarioId">();
export type ScenarioId = z.infer<typeof ScenarioId>;

export const ScenarioRef = z.union([z.literal("baseline"), ScenarioId]);

/**
 * An experiment's baseline arm is always called "baseline", whichever scenario it runs; progress
 * and results name it so. Read an arm's scenario from the plan, never from its id.
 */
export const BASELINE_ARM = "baseline";
export type ScenarioRef = z.infer<typeof ScenarioRef>;

export const AttributeName = z
  .string()
  .regex(/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/, "Attribute names are identifiers (letters, digits, _)");
export type AttributeName = z.infer<typeof AttributeName>;

export const TableId = z
  .string()
  .regex(/^[a-z][a-z0-9_]{0,63}$/, "Table id must be a lowercase slug (letters, digits, _)")
  .brand<"TableId">();
export type TableId = z.infer<typeof TableId>;

export const ColumnName = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/, "Column names are identifiers (letters, digits, _)");
export type ColumnName = z.infer<typeof ColumnName>;
