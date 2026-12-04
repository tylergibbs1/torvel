import type { TimeUnit } from "@torvel/contracts";

// The syntax tree of Torvel's expression language (docs/expressions.md). The parser builds it,
// the printer writes it back, the checker types it and the compiler lowers it to the engine.

/** Where a node starts and ends in the source text, for error carets. */
export interface Span {
  readonly start: number;
  readonly end: number;
}

export const BINARY_OPS = [
  "or",
  "and",
  "=",
  "!=",
  "<",
  "<=",
  ">",
  ">=",
  "+",
  "-",
  "*",
  "/",
  "%",
  "^",
] as const;
export type BinaryOp = (typeof BINARY_OPS)[number];
export type CompareOp = "=" | "!=" | "<" | "<=" | ">" | ">=";
export type UnaryOp = "-" | "not";

export type Expr =
  /** A finite, non-negative literal; a sign is a unary minus. */
  | { readonly kind: "number"; readonly value: number; readonly span: Span }
  /** `5 min`: a number with a time unit. */
  | {
      readonly kind: "duration";
      readonly value: number;
      readonly unit: TimeUnit;
      readonly span: Span;
    }
  | { readonly kind: "string"; readonly value: string; readonly span: Span }
  | { readonly kind: "bool"; readonly value: boolean; readonly span: Span }
  /** An entity attribute. */
  | { readonly kind: "name"; readonly name: string; readonly span: Span }
  | { readonly kind: "unary"; readonly op: UnaryOp; readonly operand: Expr; readonly span: Span }
  | {
      readonly kind: "binary";
      readonly op: BinaryOp;
      readonly left: Expr;
      readonly right: Expr;
      readonly span: Span;
    }
  | {
      readonly kind: "if";
      readonly test: Expr;
      readonly yes: Expr;
      readonly no: Expr;
      readonly span: Span;
    }
  | {
      readonly kind: "call";
      readonly fn: string;
      readonly args: readonly Expr[];
      readonly span: Span;
    };

/** Binding strength of binary operators; higher binds tighter. */
export const PRECEDENCE: Readonly<Record<BinaryOp, number>> = {
  or: 1,
  and: 2,
  "=": 4,
  "!=": 4,
  "<": 4,
  "<=": 4,
  ">": 4,
  ">=": 4,
  "+": 5,
  "-": 5,
  "*": 6,
  "/": 6,
  "%": 6,
  "^": 8,
};
/** `not` sits between `and` and the comparisons; unary minus between `*` and `^`. */
export const NOT_PRECEDENCE = 3;
export const NEG_PRECEDENCE = 7;

export const isComparison = (op: BinaryOp): op is CompareOp => PRECEDENCE[op] === 4;
