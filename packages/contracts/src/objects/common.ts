import { z } from "zod";
import { ExpressionText } from "../data/expression.ts";
import { AttributeName, ObjectId } from "../ids.ts";
import type { ObjectMetric } from "../metric-info.ts";

// What the object family files share: the common fields, the pieces several families
// reference, and the shape of a family.

export const Name = z.string().trim().min(1).max(120);
const Description = z.string().max(2000).optional();

/** Fields every model object has besides its `kind`. */
export const base = { id: ObjectId, name: Name, description: Description };

export const AttributeValue = z.union([z.number().finite(), z.string()]);
export type AttributeValue = z.infer<typeof AttributeValue>;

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
      z
        .object({ kind: z.literal("expression"), expr: ExpressionText })
        .strict()
        .describe(
          "Computed per entity (docs/expressions.md), e.g. weight * 1.2; must give the attribute's type.",
        ),
    ]),
  })
  .strict();
export type AttributeAssignment = z.infer<typeof AttributeAssignment>;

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

export const ResourceRequirement = z
  .object({ pool: ObjectId, quantity: z.number().int().min(1) })
  .strict();
export type ResourceRequirement = z.infer<typeof ResourceRequirement>;

// ---------------------------------------------------------------- family shape

/**
 * Why a label may be shown (docs/CLEAN-ROOM.md "Vocabulary"): an established,
 * non-proprietary term with a named source, or a recorded maintainer decision.
 */
export type LabelBasis =
  | { readonly kind: "precedent"; readonly source: string }
  | { readonly kind: "maintainer"; readonly reason: string };

export interface ObjectKindLabel {
  /** Display label, chosen under docs/CLEAN-ROOM.md "Vocabulary". */
  readonly label: string;
  /** What the kind does, in one line (catalog.list lists the kinds with it). */
  readonly summary: string;
  /** Names accepted (case-insensitive) as aliases of the kind in commands and search. */
  readonly aliases: readonly string[];
  readonly basis: LabelBasis;
}

/** Short functional names kept for familiarity by maintainer decision (docs/CLEAN-ROOM.md). */
export const FAMILIAR_NAME: LabelBasis = {
  kind: "maintainer",
  reason:
    "Short functional name kept for familiarity; no copied text, icons or behaviour descriptions.",
};

export const FLOW: readonly ObjectMetric[] = ["entered", "exited"];
export const HOLDS: readonly ObjectMetric[] = [...FLOW, "occupancyMean", "occupancyMax"];
export const TIMED: readonly ObjectMetric[] = [...HOLDS, "timeInObjectMean"];

type Kinded = z.ZodType<{ kind: string }>;
type KindsOf<O extends readonly Kinded[]> = z.infer<O[number]>["kind"];

/**
 * One object family: its schemas in palette order and, for each kind, its display label
 * and the object metrics that mean something for it (the engine reports the rest as
 * null or a constant 0). Contract `kind` values stay neutral; UIs and command docs show
 * `label` and accept `aliases`, which may include names users bring from other tools.
 */
export interface ObjectFamily<O extends readonly [Kinded, ...Kinded[]]> {
  readonly objects: O;
  readonly labels: { readonly [K in KindsOf<O>]: ObjectKindLabel };
  readonly metrics: { readonly [K in KindsOf<O>]: readonly ObjectMetric[] };
}

/** Types a family literal, so a kind without its label or metric list fails to compile. */
export const objectFamily = <const O extends readonly [Kinded, ...Kinded[]]>(
  family: ObjectFamily<O>,
): ObjectFamily<O> => family;
