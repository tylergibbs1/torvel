export type { BinaryOp, Expr, Span } from "./ast.ts";
export {
  type AttributeType,
  type CheckOutcome,
  checkExpression,
  type ExprScope,
  FUNCTION_NAMES,
  modelScope,
} from "./check.ts";
export {
  type ConditionComparison,
  type ConditionQuantity,
  formatGuard,
  type GuardOutcome,
  parseGuard,
} from "./guard.ts";
export type {
  ExpressionIssue,
  ExpressionIssueCode,
  ExprType,
  LocatedIssue,
} from "./issues.ts";
export { type Lowering, lowerExpression } from "./lower.ts";
export {
  MAX_EXPRESSION_DEPTH,
  type ParseOutcome,
  parseExpression,
} from "./parse.ts";
export { printExpression } from "./print.ts";
export { formatTiming, parseTimingExpr } from "./timing.ts";
