import type { Timing } from "@torvel/contracts";
import {
  DISTRIBUTION_FUNCTIONS,
  type ExprOptions,
  type ExprResult,
  type FormatOptions,
  formatDistribution,
  parseDistributionExpr,
} from "../expressions.ts";
import type { Expr } from "./ast.ts";
import { FUNCTION_NAMES } from "./check.ts";
import { parseExpression } from "./parse.ts";

// Time fields that take an expression as well as a distribution (Delay and Service times):
// the distribution form first, so `triangular(2, 3, 5)` stays a distribution with its own
// checks, and anything else the expression grammar reads becomes a computed time.

const literal = (e: Expr): boolean =>
  e.kind === "number" || (e.kind === "unary" && e.op === "-" && e.operand.kind === "number");

/** Whether `e` calls a function the language does not have (a misspelt distribution). */
function callsUnknown(e: Expr): boolean {
  switch (e.kind) {
    case "call":
      return !FUNCTION_NAMES.includes(e.fn) || e.args.some(callsUnknown);
    case "unary":
      return callsUnknown(e.operand);
    case "binary":
      return callsUnknown(e.left) || callsUnknown(e.right);
    case "if":
      return callsUnknown(e.test) || callsUnknown(e.yes) || callsUnknown(e.no);
    default:
      return false;
  }
}

/**
 * Text the distribution form owns: a number, a distribution call with literal arguments, or
 * anything calling an unknown function, so its issue names the nearest distribution.
 */
function distributionShaped(e: Expr): boolean {
  if (e.kind === "number" || e.kind === "duration" || callsUnknown(e)) return true;
  return (
    e.kind === "call" &&
    (DISTRIBUTION_FUNCTIONS as readonly string[]).includes(e.fn) &&
    e.args.every(literal)
  );
}

/**
 * `"triangular(2, 3, 5)"` → a distribution; `"base_time * 2"` → an expression in `defaultUnit`.
 * Text that is neither reports the distribution form's issue, so the field's wording stays.
 * Expressions are typed against the model by validation, not here.
 */
export function parseTimingExpr(text: string, options: ExprOptions = {}): ExprResult<Timing> {
  const asDistribution = parseDistributionExpr(text, options);
  if (asDistribution.ok) return asDistribution;
  const parsed = parseExpression(text);
  const unit = options.defaultUnit;
  if (!parsed.ok || distributionShaped(parsed.expr) || unit === undefined) return asDistribution;
  return { ok: true, value: { kind: "expression", expr: text.trim(), unit } };
}

/** The text form `parseTimingExpr` reads back (an expression's unit is the field's). */
export function formatTiming(t: Timing, options: FormatOptions = {}): string {
  return t.kind === "expression" ? t.expr : formatDistribution(t, options);
}
