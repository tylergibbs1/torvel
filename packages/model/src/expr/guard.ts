import { closest, printName } from "@torvel/contracts";
import { type CompareOp, type Expr, isComparison } from "./ast.ts";
import { ExpressionError, type LocatedIssue } from "./issues.ts";
import { parseExpression } from "./parse.ts";

// Statechart conditions are written in the expression language (docs/expressions.md), read by
// its one parser, then lowered to what an agent's statechart evaluates: comparisons of a
// quantity with a number, all of which must hold.

/** What a condition compares: the agent's own variable, or something about its neighbours. */
export type ConditionQuantity =
  | { readonly kind: "variable"; readonly name: string }
  | {
      readonly kind: "neighbors";
      readonly state?: string | undefined;
      readonly measure: "count" | "fraction";
    }
  | { readonly kind: "similarNeighbors"; readonly variable: string };

export interface ConditionComparison {
  readonly quantity: ConditionQuantity;
  readonly op: CompareOp;
  readonly value: number;
}

const QUANTITY_FUNCTIONS = ["neighbors", "neighbor_share", "similar"] as const;

const shape = (e: Expr): never => {
  throw new ExpressionError({ code: "guardShape" }, e.span.start);
};

/** `x and y and z` as its parts, left to right. */
const conjuncts = (e: Expr): readonly Expr[] =>
  e.kind === "binary" && e.op === "and" ? [...conjuncts(e.left), ...conjuncts(e.right)] : [e];

function number(e: Expr): number {
  if (e.kind === "number") return e.value;
  if (e.kind === "unary" && e.op === "-" && e.operand.kind === "number") return -e.operand.value;
  throw new ExpressionError({ code: "guardValue" }, e.span.start);
}

function quantity(e: Expr): ConditionQuantity {
  if (e.kind === "name") return { kind: "variable", name: e.name };
  if (e.kind !== "call") return shape(e);
  const fn = e.fn as (typeof QUANTITY_FUNCTIONS)[number];
  if (!QUANTITY_FUNCTIONS.includes(fn)) {
    const near = closest(e.fn, QUANTITY_FUNCTIONS) ?? null;
    throw new ExpressionError({ code: "guardQuantity", name: e.fn, near }, e.span.start);
  }
  const [arg, extra] = e.args;
  const wrong = extra ?? (arg !== undefined && arg.kind !== "name" ? arg : undefined);
  if (wrong !== undefined || (fn === "similar" && arg === undefined))
    throw new ExpressionError({ code: "guardArgument", fn }, (wrong ?? e).span.start);
  if (arg !== undefined && arg.kind !== "name") return shape(arg);
  if (fn === "similar")
    return arg === undefined ? shape(e) : { kind: "similarNeighbors", variable: arg.name };
  const measure = fn === "neighbors" ? "count" : "fraction";
  return arg === undefined
    ? { kind: "neighbors", measure }
    : { kind: "neighbors", state: arg.name, measure };
}

export type GuardOutcome =
  | { readonly ok: true; readonly value: readonly ConditionComparison[] }
  | ({ readonly ok: false; readonly message: string } & LocatedIssue);

/** `"infected > 0 and neighbors(Sick) >= 2"` → comparisons that must all hold. */
export function parseGuard(text: string): GuardOutcome {
  const parsed = parseExpression(text);
  if (!parsed.ok) return parsed;
  try {
    const value = conjuncts(parsed.expr).map((c): ConditionComparison => {
      if (c.kind !== "binary" || !isComparison(c.op)) return shape(c);
      return { quantity: quantity(c.left), op: c.op, value: number(c.right) };
    });
    return { ok: true, value };
  } catch (err) {
    if (err instanceof ExpressionError) return { ok: false, message: err.message, ...err.located };
    throw err;
  }
}

function formatQuantity(q: ConditionQuantity): string {
  switch (q.kind) {
    case "variable":
      return printName(q.name);
    case "neighbors":
      return `${q.measure === "count" ? "neighbors" : "neighbor_share"}(${q.state === undefined ? "" : printName(q.state)})`;
    case "similarNeighbors":
      return `similar(${printName(q.variable)})`;
  }
}

/** The text `parseGuard` reads back to the same comparisons. */
export function formatGuard(all: readonly ConditionComparison[]): string {
  return all.map((c) => `${formatQuantity(c.quantity)} ${c.op} ${c.value}`).join(" and ");
}
