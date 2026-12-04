import type { CompareOp, Expr } from "./ast.ts";
import { parseExpression } from "./parse.ts";

/** An attribute compared with a literal: the shape simple editors show as three controls. */
export interface Comparison {
  readonly attribute: string;
  readonly op: CompareOp;
  readonly value: number | string;
}

const literal = (e: Expr): number | string | null => {
  if (e.kind === "number" || e.kind === "string") return e.value;
  if (e.kind === "unary" && e.op === "-" && e.operand.kind === "number") return -e.operand.value;
  return null;
};

/** `weight > 10` as its parts, or null when the condition is anything else. */
export function comparisonOf(text: string): Comparison | null {
  const r = parseExpression(text);
  if (!r.ok || r.expr.kind !== "binary" || r.expr.left.kind !== "name") return null;
  const { op, left, right } = r.expr;
  if (op !== "=" && op !== "!=" && op !== "<" && op !== "<=" && op !== ">" && op !== ">=")
    return null;
  const value = literal(right);
  return value === null ? null : { attribute: left.name, op, value };
}
