/**
 * Why an expression was refused, as data with the offset it refers to. Parse issues come from
 * `parseExpression`, type issues from `checkExpression`; `expressionMessage` words each in
 * English for the CLI, MCP and validation. A new code fails to compile until it has a wording.
 */
export type ExprType = "number" | "duration" | "string" | "bool";

export type ExpressionIssue =
  // parse
  | { readonly code: "empty" }
  | { readonly code: "tooLong"; readonly max: number }
  | { readonly code: "tooDeep"; readonly max: number }
  | { readonly code: "unexpectedChar"; readonly char: string }
  | { readonly code: "unclosedString" }
  | { readonly code: "unclosedName" }
  | { readonly code: "badNumber"; readonly text: string }
  | { readonly code: "unexpectedEnd"; readonly expected: string }
  | { readonly code: "unexpectedToken"; readonly found: string; readonly expected: string }
  | { readonly code: "chainedComparison" }
  // types
  | { readonly code: "unknownName"; readonly name: string; readonly near: string | null }
  | { readonly code: "noEntity"; readonly name: string }
  | { readonly code: "conflictingAttribute"; readonly name: string }
  | { readonly code: "unknownFunction"; readonly name: string; readonly near: string | null }
  | {
      readonly code: "arity";
      readonly signature: string;
      readonly got: number;
    }
  | {
      readonly code: "argType";
      readonly signature: string;
      readonly got: readonly ExprType[];
    }
  | {
      readonly code: "operandTypes";
      readonly op: string;
      readonly left: ExprType;
      readonly right: ExprType | null;
    }
  | { readonly code: "branchTypes"; readonly yes: ExprType; readonly no: ExprType }
  | {
      readonly code: "fieldType";
      readonly expected: readonly ExprType[];
      readonly got: ExprType;
    }
  | { readonly code: "literalArg"; readonly fn: string; readonly what: string }
  | { readonly code: "unknownTable"; readonly name: string; readonly near: string | null }
  | { readonly code: "noState"; readonly fn: string }
  | { readonly code: "drawInObserver"; readonly fn: string }
  | { readonly code: "unknownObject"; readonly name: string; readonly near: string | null }
  | { readonly code: "notFlowObject"; readonly fn: string; readonly name: string }
  | {
      readonly code: "unknownColumn";
      readonly table: string;
      readonly column: string;
      readonly near: string | null;
    }
  // statechart conditions
  | { readonly code: "guardShape" }
  | { readonly code: "guardValue" }
  | { readonly code: "guardQuantity"; readonly name: string; readonly near: string | null }
  | { readonly code: "guardArgument"; readonly fn: "neighbors" | "neighbor_share" | "similar" };

export type ExpressionIssueCode = ExpressionIssue["code"];

/** An issue at a character offset of the expression text. */
export interface LocatedIssue {
  readonly issue: ExpressionIssue;
  readonly offset: number;
}

type Wording = {
  readonly [C in ExpressionIssueCode]: (issue: Extract<ExpressionIssue, { code: C }>) => string;
};

const TYPE_WORD: Readonly<Record<ExprType, string>> = {
  number: "a number",
  duration: "a duration",
  string: "text",
  bool: "a condition",
};
const either = (types: readonly ExprType[]) =>
  types.map((t) => TYPE_WORD[t]).join(" or ") || "nothing";
const near = (n: string | null) => (n === null ? "" : `: did you mean ${n}?`);

const ENGLISH: Wording = {
  empty: () => "Enter an expression such as weight > 10 or base_time * 2",
  tooLong: (i) => `Expression longer than ${i.max} characters`,
  tooDeep: (i) => `Expression nested deeper than ${i.max} levels`,
  unexpectedChar: (i) => `Unexpected character "${i.char}"`,
  unclosedString: () => 'Text started with " is not closed',
  unclosedName: () => "Name started with ` is not closed",
  badNumber: (i) => `"${i.text}" is not a finite number`,
  unexpectedEnd: (i) => `Expression ends early: expected ${i.expected}`,
  unexpectedToken: (i) => `Unexpected "${i.found}": expected ${i.expected}`,
  chainedComparison: () => "Comparisons do not chain: write a < b and b < c",
  unknownName: (i) => `No entity type has an attribute "${i.name}"${near(i.near)}`,
  noEntity: (i) => `"${i.name}" reads an attribute, but this field has no entity`,
  conflictingAttribute: (i) =>
    `"${i.name}" is a number in one entity type and text in another; give it one type`,
  unknownFunction: (i) => `Unknown function "${i.name}"${near(i.near)}`,
  arity: (i) => `${i.signature} does not take ${i.got} argument${i.got === 1 ? "" : "s"}`,
  argType: (i) => `${i.signature} does not take (${i.got.map((t) => TYPE_WORD[t]).join(", ")})`,
  operandTypes: (i) =>
    i.right === null
      ? `${i.op} does not apply to ${TYPE_WORD[i.left]}`
      : `${i.op} does not apply to ${TYPE_WORD[i.left]} and ${TYPE_WORD[i.right]}`,
  branchTypes: (i) =>
    `Both branches must have one type; then gives ${TYPE_WORD[i.yes]}, else ${TYPE_WORD[i.no]}`,
  fieldType: (i) => `This field takes ${either(i.expected)}, not ${TYPE_WORD[i.got]}`,
  literalArg: (i) => `${i.fn} needs the ${i.what} written as text in quotes`,
  unknownTable: (i) => `No table "${i.name}"${near(i.near)}`,
  noState: (i) => `${i.fn}() reads the running model; only datasets and statistics can`,
  drawInObserver: (i) =>
    `${i.fn}() draws a random number; datasets and statistics only observe, so they cannot`,
  unknownObject: (i) => `No object "${i.name}"${near(i.near)}`,
  notFlowObject: (i) =>
    `${i.fn}() counts entities passing an object; "${i.name}" is a resource pool`,
  unknownColumn: (i) => `Table "${i.table}" has no column "${i.column}"${near(i.near)}`,
  guardShape: () =>
    "A statechart condition is comparisons joined by and, such as infected > 0 and neighbors(Sick) >= 2",
  guardValue: () => "Compare with a number, such as 2 or 0.5",
  guardQuantity: (i) =>
    i.near === null
      ? `Unknown function "${i.name}". Use neighbors, neighbor_share or similar`
      : `Unknown function "${i.name}": did you mean ${i.near}?`,
  guardArgument: (i) =>
    i.fn === "similar"
      ? "similar takes one variable name, such as similar(group)"
      : `${i.fn} takes a state name or nothing, such as ${i.fn}(Sick)`,
};

function expressionMessage(issue: ExpressionIssue): string {
  return (ENGLISH[issue.code] as (i: ExpressionIssue) => string)(issue);
}

/** Thrown inside the parser and checker, caught at their entry points. */
export class ExpressionError extends Error {
  readonly located: LocatedIssue;
  constructor(issue: ExpressionIssue, offset: number) {
    super(expressionMessage(issue));
    this.located = { issue, offset };
  }
}
