import { z } from "zod";
import { Distribution } from "../distribution.ts";
import { AttributeName } from "../ids.ts";
import { TimeUnit } from "../units.ts";

// Expression text in the model (docs/expressions.md). The contract keeps it as text; the
// parser and type checker in @torvel/model read it at validation, with error offsets.

export const MAX_EXPRESSION_TEXT = 4000;

export const ExpressionText = z.string().trim().min(1).max(MAX_EXPRESSION_TEXT);
export type ExpressionText = z.infer<typeof ExpressionText>;

/** Words that name an attribute only in backticks. */
export const EXPRESSION_KEYWORDS: ReadonlySet<string> = new Set([
  "and",
  "or",
  "not",
  "if",
  "then",
  "else",
  "true",
  "false",
]);

const PLAIN_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** An attribute name as expression text, in backticks when it would read as a keyword. */
export function printName(name: string): string {
  return PLAIN_NAME.test(name) && !EXPRESSION_KEYWORDS.has(name) ? name : `\`${name}\``;
}

/** Text as an expression literal, with `\"` and `\\` escapes. */
export function printString(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/** A number or text value as an expression; a negative number is a negation. */
function printValue(value: number | string): string {
  if (typeof value === "string") return printString(value);
  return value < 0 ? `-${String(-value)}` : String(value);
}

/**
 * The condition form stored before expressions: an attribute compared with a value. Read as
 * the expression `attribute op value`, which behaves identically (an entity whose type lacks
 * the attribute does not satisfy it).
 */
const LegacyCondition = z
  .object({
    attribute: AttributeName,
    op: z.enum(["=", "!=", "<", "<=", ">", ">="]),
    value: z.union([z.number().finite(), z.string()]),
  })
  .strict()
  .transform((c) => `${printName(c.attribute)} ${c.op} ${printValue(c.value)}`);

/** A condition: expression text, or the older attribute comparison, which becomes text. */
export const ConditionText = z.union([ExpressionText, LegacyCondition]).pipe(ExpressionText);

/**
 * A time computed per entity: `expr` is a number in `unit` or a duration (`base * 2 min`).
 * Allowed in Delay and Service times, where an entity is there to read.
 */
const ExpressionTime = z
  .object({ kind: z.literal("expression"), expr: ExpressionText, unit: TimeUnit })
  .strict();
export type ExpressionTime = z.infer<typeof ExpressionTime>;

/** A time field that takes a distribution or an expression. */
export const Timing = z
  .discriminatedUnion("kind", [...Distribution.options, ExpressionTime])
  .meta({ id: "Timing" });
export type Timing = z.infer<typeof Timing>;
