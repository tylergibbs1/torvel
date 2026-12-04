import { type Column, closest, type Model, type Table } from "@torvel/contracts";
import type { BinaryOp, Expr } from "./ast.ts";
import { ExpressionError, type ExprType, type LocatedIssue } from "./issues.ts";
import { parseExpression } from "./parse.ts";

// The type rules of docs/expressions.md: every expression has one of four types, known before
// a run, so a field never receives a value it cannot use.

export type { ExprType };

/** An attribute's type across the model's entity types; `conflict` when they disagree. */
export type AttributeType = "number" | "string" | "conflict";

/** What names an expression may read in one field. */
export interface ExprScope {
  /** Attribute types by name; null in fields that have no entity (an interarrival time). */
  readonly attributes: ReadonlyMap<string, AttributeType> | null;
  readonly tables: ReadonlyMap<string, Table>;
  /**
   * Objects the state functions may read, flow objects or pools, in observer fields (datasets and
   * statistics); absent elsewhere, where the running model cannot be read.
   */
  readonly state?: ReadonlyMap<string, "node" | "pool">;
  /** Observer fields only observe: random draws are refused. */
  readonly noDraws?: boolean;
}

/** State functions and whether they name an object: `contents("q_pack")`, `wip()`. */
const STATE_FUNCTIONS = {
  wip: { text: "wip()", object: false, result: "number" },
  completed: { text: "completed()", object: false, result: "number" },
  arrivals: { text: "arrivals()", object: false, result: "number" },
  contents: { text: 'contents("object")', object: true, result: "number" },
  entered: { text: 'entered("object")', object: true, result: "number" },
  exited: { text: 'exited("object")', object: true, result: "number" },
  state: { text: 'state("object")', object: true, result: "string" },
} as const satisfies Record<string, { text: string; object: boolean; result: "number" | "string" }>;
export type StateFunction = keyof typeof STATE_FUNCTIONS;
export const isStateFunction = (fn: string): fn is StateFunction => fn in STATE_FUNCTIONS;

const DRAWS = new Set([
  "random",
  "uniform",
  "triangular",
  "exponential",
  "normal",
  "lognormal",
  "erlang",
]);

/** The object a state function names, checked against the scope. */
export function stateTarget(
  e: Extract<Expr, { kind: "call" }>,
  scope: ExprScope,
): { id: string; kind: "node" | "pool" } | null {
  const fn = e.fn as StateFunction;
  const sig = STATE_FUNCTIONS[fn];
  const at = e.span.start;
  if (scope.state === undefined) throw new ExpressionError({ code: "noState", fn }, at);
  if (e.args.length !== (sig.object ? 1 : 0))
    throw new ExpressionError({ code: "arity", signature: sig.text, got: e.args.length }, at);
  if (!sig.object) return null;
  const id = stringLiteral(e.args[0], fn, "object id", at);
  const kind = scope.state.get(id);
  if (kind === undefined)
    throw new ExpressionError(
      { code: "unknownObject", name: id, near: closest(id, [...scope.state.keys()]) },
      e.args[0]?.span.start ?? at,
    );
  if (kind === "pool" && (fn === "entered" || fn === "exited"))
    throw new ExpressionError({ code: "notFlowObject", fn, name: id }, at);
  return { id, kind };
}

/** The scope of a model's entity fields: every attribute any entity type declares. */
export function modelScope(model: Model, entity = true): ExprScope {
  const attributes = new Map<string, AttributeType>();
  for (const t of model.entityTypes)
    for (const [name, def] of Object.entries(t.attributes)) {
      const had = attributes.get(name);
      attributes.set(name, had === undefined || had === def.type ? def.type : "conflict");
    }
  return {
    attributes: entity ? attributes : null,
    tables: new Map((model.tables ?? []).map((t) => [t.id as string, t])),
  };
}

const columnType = (c: Column): ExprType =>
  c.type === "number" ? "number" : c.type === "duration" ? "duration" : "string";

const NUMERIC: readonly ExprType[] = ["number", "duration"];

interface Signature {
  readonly text: string;
  /** The result type for these argument types, or null when they do not fit. */
  readonly result: (args: readonly ExprType[]) => ExprType | null;
}

/** All arguments number, or all duration: that type. */
const sameNumeric =
  (arity: number | "many") =>
  (args: readonly ExprType[]): ExprType | null => {
    if (arity === "many" ? args.length === 0 : args.length !== arity) return null;
    const first = args[0] as ExprType;
    return NUMERIC.includes(first) && args.every((a) => a === first) ? first : null;
  };
const numberOnly =
  (arity: number) =>
  (args: readonly ExprType[]): ExprType | null =>
    args.length === arity && args.every((a) => a === "number") ? "number" : null;

const FUNCTIONS: Readonly<Record<string, Signature>> = {
  min: { text: "min(a, b, …)", result: sameNumeric("many") },
  max: { text: "max(a, b, …)", result: sameNumeric("many") },
  abs: { text: "abs(x)", result: sameNumeric(1) },
  floor: { text: "floor(x)", result: numberOnly(1) },
  ceil: { text: "ceil(x)", result: numberOnly(1) },
  round: { text: "round(x)", result: numberOnly(1) },
  sqrt: { text: "sqrt(x)", result: numberOnly(1) },
  ln: { text: "ln(x)", result: numberOnly(1) },
  exp: { text: "exp(x)", result: numberOnly(1) },
  now: { text: "now()", result: (a) => (a.length === 0 ? "duration" : null) },
  random: { text: "random()", result: (a) => (a.length === 0 ? "number" : null) },
  uniform: { text: "uniform(min, max)", result: sameNumeric(2) },
  triangular: { text: "triangular(min, mode, max)", result: sameNumeric(3) },
  exponential: { text: "exponential(mean)", result: sameNumeric(1) },
  normal: { text: "normal(mean, sd)", result: sameNumeric(2) },
  lognormal: { text: "lognormal(mean, sd)", result: sameNumeric(2) },
  erlang: {
    text: "erlang(k, mean)",
    result: (a) =>
      a.length === 2 && a[0] === "number" && NUMERIC.includes(a[1] as ExprType)
        ? (a[1] as ExprType)
        : null,
  },
};
const LOOKUP = 'lookup("table", "key column", key, "value column"[, default])';

/** Every function the language knows, wherever it may be called. */
export const FUNCTION_NAMES: readonly string[] = [
  ...Object.keys(FUNCTIONS),
  "lookup",
  ...Object.keys(STATE_FUNCTIONS),
];

/**
 * The functions a field with `scope` may call, for completion: the state functions only where
 * the scope reads the running model (datasets and statistics), since everywhere else rejects them.
 */
export function functionNames(scope: ExprScope): readonly string[] {
  return scope.state === undefined
    ? FUNCTION_NAMES.filter((n) => !isStateFunction(n))
    : FUNCTION_NAMES;
}

function stringLiteral(e: Expr | undefined, fn: string, what: string, at: number): string {
  if (e?.kind !== "string")
    throw new ExpressionError({ code: "literalArg", fn, what }, e?.span.start ?? at);
  return e.value;
}

/** The lookup's table and its key and value columns, resolved from the literal arguments. */
export function lookupTarget(
  e: Extract<Expr, { kind: "call" }>,
  scope: ExprScope,
): { table: Table; key: number; value: number } {
  const at = e.span.start;
  const tableName = stringLiteral(e.args[0], "lookup", "table", at);
  const table = scope.tables.get(tableName);
  if (table === undefined)
    throw new ExpressionError(
      { code: "unknownTable", name: tableName, near: closest(tableName, [...scope.tables.keys()]) },
      e.args[0]?.span.start ?? at,
    );
  const column = (arg: Expr | undefined, what: string): number => {
    const name = stringLiteral(arg, "lookup", what, at);
    const i = table.columns.findIndex((c) => c.name === name);
    if (i < 0)
      throw new ExpressionError(
        {
          code: "unknownColumn",
          table: tableName,
          column: name,
          near: closest(
            name,
            table.columns.map((c) => c.name),
          ),
        },
        arg?.span.start ?? at,
      );
    return i;
  };
  return { table, key: column(e.args[1], "key column"), value: column(e.args[3], "value column") };
}

function typeOf(e: Expr, scope: ExprScope): ExprType {
  const at = e.span.start;
  switch (e.kind) {
    case "number":
      return "number";
    case "duration":
      return "duration";
    case "string":
      return "string";
    case "bool":
      return "bool";
    case "name": {
      if (scope.attributes === null)
        throw new ExpressionError({ code: "noEntity", name: e.name }, at);
      const t = scope.attributes.get(e.name);
      if (t === undefined)
        throw new ExpressionError(
          {
            code: "unknownName",
            name: e.name,
            near: closest(e.name, [...scope.attributes.keys()]),
          },
          at,
        );
      if (t === "conflict")
        throw new ExpressionError({ code: "conflictingAttribute", name: e.name }, at);
      return t;
    }
    case "unary": {
      const t = typeOf(e.operand, scope);
      const ok = e.op === "not" ? t === "bool" : NUMERIC.includes(t);
      if (!ok)
        throw new ExpressionError({ code: "operandTypes", op: e.op, left: t, right: null }, at);
      return t;
    }
    case "binary": {
      const l = typeOf(e.left, scope);
      const r = typeOf(e.right, scope);
      const result = binaryType(e.op, l, r);
      if (result === null)
        throw new ExpressionError({ code: "operandTypes", op: e.op, left: l, right: r }, at);
      return result;
    }
    case "if": {
      const test = typeOf(e.test, scope);
      if (test !== "bool")
        throw new ExpressionError(
          { code: "fieldType", expected: ["bool"], got: test },
          e.test.span.start,
        );
      const yes = typeOf(e.yes, scope);
      const no = typeOf(e.no, scope);
      if (yes !== no) throw new ExpressionError({ code: "branchTypes", yes, no }, e.no.span.start);
      return yes;
    }
    case "call": {
      if (e.fn === "lookup") {
        if (e.args.length !== 4 && e.args.length !== 5)
          throw new ExpressionError({ code: "arity", signature: LOOKUP, got: e.args.length }, at);
        const { table, key, value } = lookupTarget(e, scope);
        const keyType = columnType(table.columns[key] as Column);
        const valueType = columnType(table.columns[value] as Column);
        const got = typeOf(e.args[2] as Expr, scope);
        const fallback = e.args[4] === undefined ? valueType : typeOf(e.args[4], scope);
        if (got !== keyType || fallback !== valueType)
          throw new ExpressionError(
            {
              code: "argType",
              signature: LOOKUP,
              got: ["string", "string", got, "string", fallback],
            },
            at,
          );
        return valueType;
      }
      if (isStateFunction(e.fn)) {
        stateTarget(e, scope);
        return STATE_FUNCTIONS[e.fn].result;
      }
      if (scope.noDraws === true && DRAWS.has(e.fn))
        throw new ExpressionError({ code: "drawInObserver", fn: e.fn }, at);
      const sig = FUNCTIONS[e.fn];
      if (sig === undefined)
        throw new ExpressionError(
          { code: "unknownFunction", name: e.fn, near: closest(e.fn, FUNCTION_NAMES) },
          at,
        );
      const args = e.args.map((a) => typeOf(a, scope));
      const result = sig.result(args);
      if (result !== null) return result;
      const arityOnly =
        sig.result(args.map(() => "number")) === null &&
        sig.result(args.map(() => "duration")) === null;
      throw new ExpressionError(
        arityOnly && e.fn !== "erlang"
          ? { code: "arity", signature: sig.text, got: args.length }
          : { code: "argType", signature: sig.text, got: args },
        at,
      );
    }
  }
}

function binaryType(op: BinaryOp, l: ExprType, r: ExprType): ExprType | null {
  const num = (t: ExprType) => t === "number";
  const dur = (t: ExprType) => t === "duration";
  switch (op) {
    case "or":
    case "and":
      return l === "bool" && r === "bool" ? "bool" : null;
    case "=":
    case "!=":
      return l === r ? "bool" : null;
    case "<":
    case "<=":
    case ">":
    case ">=":
      return l === r && NUMERIC.includes(l) ? "bool" : null;
    case "+":
    case "-":
      return l === r && NUMERIC.includes(l) ? l : null;
    case "*":
      if (num(l) && num(r)) return "number";
      return (num(l) && dur(r)) || (dur(l) && num(r)) ? "duration" : null;
    case "/":
      if (num(r) && NUMERIC.includes(l)) return l;
      return dur(l) && dur(r) ? "number" : null;
    case "%":
      return l === r && NUMERIC.includes(l) ? l : null;
    case "^":
      return num(l) && num(r) ? "number" : null;
  }
}

export type CheckOutcome =
  | { readonly ok: true; readonly expr: Expr; readonly type: ExprType }
  | ({ readonly ok: false; readonly message: string } & LocatedIssue);

/** The type of a parsed expression in `scope`, or the first type issue. */
function typeExpression(
  expr: Expr,
  scope: ExprScope,
  expected?: readonly ExprType[],
): CheckOutcome {
  try {
    const type = typeOf(expr, scope);
    if (expected !== undefined && !expected.includes(type))
      throw new ExpressionError({ code: "fieldType", expected, got: type }, expr.span.start);
    return { ok: true, expr, type };
  } catch (err) {
    if (err instanceof ExpressionError) return { ok: false, message: err.message, ...err.located };
    throw err;
  }
}

/** Parses and types `text` for a field that takes one of `expected`. */
export function checkExpression(
  text: string,
  scope: ExprScope,
  expected: readonly ExprType[],
): CheckOutcome {
  const parsed = parseExpression(text);
  return parsed.ok ? typeExpression(parsed.expr, scope, expected) : parsed;
}
