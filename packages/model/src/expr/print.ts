import { printName, printString } from "@torvel/contracts";
import { type BinaryOp, type Expr, NEG_PRECEDENCE, NOT_PRECEDENCE, PRECEDENCE } from "./ast.ts";

// The inverse of `parseExpression`: parse(print(e)) has the same tree as e (spans aside). It
// writes the fewest brackets the precedence rules allow, so printed text reads as typed.

const ATOM = 10;
const IF = 0;

function precedence(e: Expr): number {
  switch (e.kind) {
    case "binary":
      return PRECEDENCE[e.op];
    case "unary":
      return e.op === "-" ? NEG_PRECEDENCE : NOT_PRECEDENCE;
    case "if":
      return IF;
    default:
      return ATOM;
  }
}

const wrap = (text: string, needed: boolean) => (needed ? `(${text})` : text);

/** Whether `child` needs brackets as an operand of binary `op` on the given side. */
function bracketed(op: BinaryOp, child: Expr, side: "left" | "right"): boolean {
  const p = PRECEDENCE[op];
  const c = precedence(child);
  // A comparison never takes a comparison operand; `^` groups to the right; the rest to the left.
  if (p === 4) return c <= p;
  if (op === "^") return side === "left" ? c <= p : c < p;
  return side === "left" ? c < p : c <= p;
}

export function printExpression(e: Expr): string {
  switch (e.kind) {
    case "number":
      return String(e.value);
    case "duration":
      return `${String(e.value)} ${e.unit}`;
    case "string":
      return printString(e.value);
    case "bool":
      return e.value ? "true" : "false";
    case "name":
      return printName(e.name);
    case "unary": {
      const inner = printExpression(e.operand);
      const p = precedence(e);
      if (e.op === "not") return `not ${wrap(inner, precedence(e.operand) < p)}`;
      const operand = e.operand;
      return `-${wrap(inner, precedence(operand) <= p)}`;
    }
    case "binary": {
      const left = wrap(printExpression(e.left), bracketed(e.op, e.left, "left"));
      const right = wrap(printExpression(e.right), bracketed(e.op, e.right, "right"));
      return e.op === "^" ? `${left}^${right}` : `${left} ${e.op} ${right}`;
    }
    case "if":
      return `if ${printExpression(e.test)} then ${printExpression(e.yes)} else ${printExpression(e.no)}`;
    case "call":
      return `${e.fn}(${e.args.map(printExpression).join(", ")})`;
  }
}
