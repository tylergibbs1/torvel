import { z } from "zod";
import { ColumnName, TableId } from "../data/table.ts";
import { EntityTypeId } from "../ids.ts";
import { Duration, TimeUnit } from "../units.ts";
import { base, objectFamily } from "./common.ts";

// The data family: objects driven by the model's tables (packages/contracts/src/data).

/** An attribute set on each arrival from a column of its row. */
const ColumnAssignment = z.object({ attribute: z.string().min(1), column: ColumnName }).strict();

/**
 * Where arrivals come from.
 * - `trace`: one arrival per row, at the time in column `at` (a duration since the run start,
 *   exact to the millisecond), with `assign` taken from the row. Rows are in time order.
 * - `rate`: a nonhomogeneous Poisson process: each row starts a period at column `from` (a
 *   duration; the first is 0) with `rate` arrivals per `per`, held until the next row. With
 *   `repeat` the table starts over every `repeat`; without it the last rate holds.
 */
export const TableArrivals = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("trace"),
      table: TableId,
      at: ColumnName,
      assign: z.array(ColumnAssignment).default([]),
    })
    .strict(),
  z
    .object({
      kind: z.literal("rate"),
      table: TableId,
      from: ColumnName,
      rate: ColumnName,
      per: TimeUnit.default("h"),
      repeat: Duration.optional(),
    })
    .strict(),
]);
export type TableArrivals = z.infer<typeof TableArrivals>;

/**
 * Creates entities when a table says: recorded arrival times, or a rate that changes over the
 * day. Entities the next object refuses wait inside, in creation order; arrivals keep to the
 * table.
 */
const TableSource = z
  .object({
    ...base,
    kind: z.literal("tableSource"),
    entityType: EntityTypeId,
    arrivals: TableArrivals,
  })
  .strict();

export const DATA_FAMILY = objectFamily({
  objects: [TableSource],
  labels: {
    tableSource: {
      label: "Table source",
      summary: "Creates entities from the rows of a table: arrival times or rates by period.",
      aliases: ["table source", "arrival table", "trace arrivals", "rate table"],
      basis: {
        kind: "precedent",
        source: "Trace-driven input and nonhomogeneous Poisson arrivals, Law (2015) §6.1, §6.12",
      },
    },
  },
  metrics: { tableSource: ["exited"] },
});
