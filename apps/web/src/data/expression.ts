import {
  type AttributeAssignment,
  EXPRESSION_KEYWORDS,
  printString,
  type Table,
} from "@torvel/contracts";
import {
  type AttributeType,
  type ConditionComparison,
  checkExpression,
  type ExpressionIssue,
  type ExpressionIssueCode,
  type ExprScope,
  type ExprType,
  functionNames,
  parseExpression,
  parseGuard,
} from "@torvel/model";
import { t } from "../locales/t.ts";
import type { ModelDocument } from "./types.ts";

// The expression language (docs/expressions.md) in the editor: the model's one parser and
// checker, their issues worded from the message catalogue, and completion at the caret.

type Wording = {
  readonly [C in ExpressionIssueCode]: (issue: Extract<ExpressionIssue, { code: C }>) => string;
};

const typeWord = (type: ExprType): string => {
  switch (type) {
    case "number":
      return t("expr.type.number");
    case "duration":
      return t("expr.type.duration");
    case "string":
      return t("expr.type.text");
    case "bool":
      return t("expr.type.condition");
  }
};

/** One wording per issue the parser and checker raise; a new code fails to compile here. */
const WORDING: Wording = {
  empty: () => t("expr.empty"),
  tooLong: (i) => t("expr.tooLong", { max: i.max }),
  tooDeep: (i) => t("expr.tooDeep", { max: i.max }),
  unexpectedChar: (i) => t("expr.unexpectedChar", { char: i.char }),
  unclosedString: () => t("expr.unclosedString"),
  unclosedName: () => t("expr.unclosedName"),
  badNumber: (i) => t("expr.badNumber", { text: i.text }),
  unexpectedEnd: (i) => t("expr.unexpectedEnd", { expected: i.expected }),
  unexpectedToken: (i) => t("expr.unexpectedToken", { found: i.found, expected: i.expected }),
  chainedComparison: () => t("expr.chainedComparison"),
  unknownName: (i) =>
    i.near === null
      ? t("expr.unknownName", { name: i.name })
      : t("expr.unknownNameNear", { name: i.name, near: i.near }),
  noEntity: (i) => t("expr.noEntity", { name: i.name }),
  conflictingAttribute: (i) => t("expr.conflictingAttribute", { name: i.name }),
  unknownFunction: (i) =>
    i.near === null
      ? t("expr.unknownFunction", { name: i.name })
      : t("expr.unknownFunctionNear", { name: i.name, near: i.near }),
  arity: (i) => t("expr.arity", { signature: i.signature, count: i.got }),
  argType: (i) =>
    t("expr.argType", { signature: i.signature, got: i.got.map(typeWord).join(", ") }),
  operandTypes: (i) =>
    i.right === null
      ? t("expr.operandType", { op: i.op, type: typeWord(i.left) })
      : t("expr.operandTypes", { op: i.op, left: typeWord(i.left), right: typeWord(i.right) }),
  branchTypes: (i) => t("expr.branchTypes", { yes: typeWord(i.yes), no: typeWord(i.no) }),
  fieldType: (i) =>
    t("expr.fieldType", {
      expected: i.expected.map(typeWord).join(t("expr.or")),
      got: typeWord(i.got),
    }),
  literalArg: (i) => t("expr.literalArg", { fn: i.fn, what: i.what }),
  unknownTable: (i) =>
    i.near === null
      ? t("expr.unknownTable", { name: i.name })
      : t("expr.unknownTableNear", { name: i.name, near: i.near }),
  unknownColumn: (i) =>
    i.near === null
      ? t("expr.unknownColumn", { table: i.table, column: i.column })
      : t("expr.unknownColumnNear", { table: i.table, column: i.column, near: i.near }),
  guardShape: () => t("expr.guardShape"),
  guardValue: () => t("expr.guardNumber"),
  guardQuantity: (i) =>
    i.near === null
      ? t("expr.guardQuantity", { name: i.name })
      : t("expr.guardQuantityNear", { name: i.name, near: i.near }),
  guardArgument: (i) =>
    i.fn === "similar" ? t("expr.guardArgumentSimilar") : t("expr.guardArgument", { fn: i.fn }),
  noState: (i) => t("expr.noState", { fn: i.fn }),
  drawInObserver: (i) => t("expr.drawInObserver", { fn: i.fn }),
  unknownObject: (i) =>
    i.near === null
      ? t("expr.unknownObject", { name: i.name })
      : t("expr.unknownObjectNear", { name: i.name, near: i.near }),
  notFlowObject: (i) => t("expr.notFlowObject", { fn: i.fn, name: i.name }),
};

function expressionIssueText(issue: ExpressionIssue): string {
  return (WORDING[issue.code] as (i: ExpressionIssue) => string)(issue);
}

/** How a field reads its text: fine, or why not and at which character. */
export type TextRead =
  | { readonly ok: true }
  | { readonly ok: false; readonly message: string; readonly offset: number };

/** What the document's entity fields may read: every attribute (typed), and every table. */
export function docScope(doc: ModelDocument): ExprScope {
  const attributes = new Map<string, AttributeType>();
  for (const type of doc.entityTypes)
    for (const name of type.attributes) {
      const here: AttributeType = type.numbers.includes(name) ? "number" : "string";
      const had = attributes.get(name);
      attributes.set(name, had === undefined || had === here ? here : "conflict");
    }
  return { attributes, tables: new Map(doc.tables.map((x) => [x.id as string, x])) };
}

/** Parses and types `text` for a field that takes one of `expected`, worded for the editor. */
export function checkText(text: string, scope: ExprScope, expected: readonly ExprType[]): TextRead {
  const r = checkExpression(text, scope, expected);
  return r.ok
    ? { ok: true }
    : { ok: false, message: expressionIssueText(r.issue), offset: r.offset };
}

export type GuardRead =
  | { readonly ok: true; readonly value: readonly ConditionComparison[] }
  | { readonly ok: false; readonly message: string; readonly offset: number };

/** A statechart condition (`infected > 0 and neighbors(Sick) >= 2`), worded for the editor. */
export function readGuard(text: string): GuardRead {
  const r = parseGuard(text);
  return r.ok ? r : { ok: false, message: expressionIssueText(r.issue), offset: r.offset };
}

export type CompletionKind =
  | "attribute"
  | "function"
  | "keyword"
  | "table"
  | "column"
  | "variable"
  | "state";

export interface CompletionItem {
  readonly name: string;
  readonly kind: CompletionKind;
}

/** Names offered at the caret, and the span of text a pick replaces. */
export interface Completion {
  readonly from: number;
  readonly to: number;
  readonly items: readonly CompletionItem[];
}

/** What a field can name: words anywhere, the names a function takes, and the tables. */
export interface Vocabulary {
  readonly words: readonly CompletionItem[];
  /** Names offered inside `fn(`, by function. */
  readonly args?: Readonly<Record<string, readonly CompletionItem[]>>;
  readonly tables?: ReadonlyMap<string, Table>;
}

const keywords = (): CompletionItem[] =>
  [...EXPRESSION_KEYWORDS].map((name) => ({ name, kind: "keyword" }));

/** Attributes, functions and keywords of the language, and the model's tables. */
export function scopeVocabulary(scope: ExprScope): Vocabulary {
  return {
    words: [
      ...[...(scope.attributes?.keys() ?? [])].map(
        (name): CompletionItem => ({ name, kind: "attribute" }),
      ),
      ...functionNames(scope).map((name): CompletionItem => ({ name, kind: "function" })),
      ...keywords(),
    ],
    tables: scope.tables,
  };
}

/** A statechart condition names the agent's variables, its states and three quantities. */
export function guardVocabulary(
  variables: readonly string[],
  states: readonly string[],
): Vocabulary {
  const stateItems = states.map((name): CompletionItem => ({ name, kind: "state" }));
  const variableItems = variables.map((name): CompletionItem => ({ name, kind: "variable" }));
  return {
    words: [
      ...variableItems,
      ...["neighbors", "neighbor_share", "similar"].map(
        (name): CompletionItem => ({
          name,
          kind: "function",
        }),
      ),
      { name: "and", kind: "keyword" },
    ],
    args: { neighbors: stateItems, neighbor_share: stateItems, similar: variableItems },
  };
}

const MAX_ITEMS = 8;

function matching(prefix: string, items: readonly CompletionItem[]): CompletionItem[] {
  const p = prefix.toLowerCase();
  const seen = new Set<string>();
  return items
    .filter((i) => {
      if (seen.has(i.name) || i.name === prefix || !i.name.toLowerCase().startsWith(p))
        return false;
      seen.add(i.name);
      return true;
    })
    .sort((a, b) => a.name.length - b.name.length || a.name.localeCompare(b.name))
    .slice(0, MAX_ITEMS);
}

const offer = (from: number, to: number, items: readonly CompletionItem[]): Completion | null =>
  items.length === 0 ? null : { from, to, items };

const named = (kind: CompletionKind) => (name: string) => ({ name, kind });

/**
 * What can be typed at `caret`: a table in the first text argument of `lookup(`, one of its
 * columns in the second and fourth, a function's own names inside its brackets, otherwise a
 * word of the vocabulary that starts with the one before the caret. Null with nothing to offer.
 */
export function completionAt(
  text: string,
  caret: number,
  vocabulary: Vocabulary,
): Completion | null {
  const before = text.slice(0, caret);
  const tables = vocabulary.tables ?? new Map<string, Table>();
  const table = /lookup\(\s*"([^"]*)$/.exec(before);
  if (table) {
    const prefix = table[1] ?? "";
    return offer(
      caret - prefix.length,
      caret,
      matching(prefix, [...tables.keys()].map(named("table"))),
    );
  }
  const column =
    /lookup\(\s*"([^"]*)"\s*,\s*"([^"]*)$/.exec(before) ??
    /lookup\(\s*"([^"]*)"\s*,\s*"[^"]*"\s*,[^,"]*,\s*"([^"]*)$/.exec(before);
  if (column) {
    const prefix = column[2] ?? "";
    const columns = tables.get(column[1] ?? "")?.columns.map((c) => c.name) ?? [];
    return offer(caret - prefix.length, caret, matching(prefix, columns.map(named("column"))));
  }
  if ((before.match(/"/g)?.length ?? 0) % 2 === 1) return null;
  const inside = /([A-Za-z_][A-Za-z0-9_]*)\(\s*([A-Za-z0-9_]*)$/.exec(before);
  const args = inside ? vocabulary.args?.[inside[1] ?? ""] : undefined;
  if (inside && args) {
    const prefix = inside[2] ?? "";
    return offer(caret - prefix.length, caret, matching(prefix, args));
  }
  const word = /[A-Za-z_][A-Za-z0-9_]*$/.exec(before)?.[0];
  if (word === undefined) return null;
  return offer(caret - word.length, caret, matching(word, vocabulary.words));
}

/** `text` with `item` in place of the completion's span, and where the caret goes. */
export function applyCompletion(
  text: string,
  c: Completion,
  item: CompletionItem,
): { text: string; caret: number } {
  const call = item.kind === "function" && text[c.to] !== "(";
  const inserted = call ? `${item.name}(` : item.name;
  return {
    text: text.slice(0, c.from) + inserted + text.slice(c.to),
    caret: c.from + inserted.length,
  };
}

type AssignedValue = Exclude<AttributeAssignment["value"], { kind: "choice" }>;

/** An Assign row's text: a fixed value as a literal (`3`, `"red"`), an expression as written. */
export function valueText(value: AssignedValue): string {
  if (value.kind === "expression") return value.expr;
  return typeof value.value === "number" ? String(value.value) : printString(value.value);
}

/** What an Assign row stores for text that reads fine: a literal stays fixed, else it is computed. */
export function assignedValue(text: string): AssignedValue {
  const r = parseExpression(text);
  if (r.ok) {
    const e = r.expr;
    if (e.kind === "number" || e.kind === "string") return { kind: "fixed", value: e.value };
    if (e.kind === "unary" && e.op === "-" && e.operand.kind === "number")
      return { kind: "fixed", value: -e.operand.value };
  }
  return { kind: "expression", expr: text.trim() };
}
