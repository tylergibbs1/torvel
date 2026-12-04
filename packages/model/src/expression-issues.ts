/**
 * Why an expression was refused, as data. The model words each issue in English for the CLI and
 * MCP (`exprMessage`); the editor words the same issue from its message catalogue, so both say
 * the same thing about the same text and a new issue fails to compile until both can say it.
 */
interface Arity {
  readonly signature: string;
  readonly count: number;
  readonly got: number;
}

export type ExprIssue =
  | { readonly code: "empty" }
  | { readonly code: "tooLong"; readonly max: number }
  | { readonly code: "unexpectedChar"; readonly char: string }
  | { readonly code: "expectForm" }
  | { readonly code: "expectParen"; readonly name: string }
  | { readonly code: "missingClose" }
  | { readonly code: "notNumber"; readonly text: string }
  | { readonly code: "negative" }
  | { readonly code: "unknown"; readonly name: string; readonly examples: string }
  | { readonly code: "unknownNear"; readonly name: string; readonly near: string }
  | { readonly code: "trailing"; readonly head: string }
  | ({ readonly code: "arity" } & Arity)
  | ({ readonly code: "arityAtLeast" } & Arity)
  | { readonly code: "tooMany"; readonly max: number }
  | { readonly code: "weights" }
  | { readonly code: "needUnit" }
  | { readonly code: "unknownUnit"; readonly unit: string }
  | { readonly code: "expMean" }
  | { readonly code: "lognormal" }
  | { readonly code: "lognormalLog" }
  | { readonly code: "erlangK"; readonly max: number }
  | { readonly code: "erlangMean" }
  | { readonly code: "uniform" }
  | { readonly code: "triMinMax" }
  | { readonly code: "triMode" }
  | { readonly code: "emptyCondition" }
  | { readonly code: "expectQuantity" }
  | { readonly code: "unknownQuantity"; readonly name: string; readonly near: string | null }
  | { readonly code: "expectComparison"; readonly head: string };

export type ExprIssueCode = ExprIssue["code"];

/** One wording per issue; `ExprIssueText` makes a missing one a compile error. */
export type ExprIssueText = {
  readonly [C in ExprIssueCode]: (issue: Extract<ExprIssue, { code: C }>) => string;
};

const ENGLISH: ExprIssueText = {
  empty: () => "Enter a value or a distribution such as triangular(2, 3, 5)",
  tooLong: (i) => `Expression longer than ${i.max} characters`,
  unexpectedChar: (i) => `Unexpected character "${i.char}"`,
  expectForm: () => "Expected a number or name(args)",
  expectParen: (i) => `Expected "(" after ${i.name}`,
  missingClose: () => 'Missing closing ")"',
  notNumber: (i) => `"${i.text}" is not a number`,
  negative: () => "Durations cannot be negative",
  unknown: (i) => `Unknown distribution "${i.name}". Try ${i.examples}`,
  unknownNear: (i) => `Unknown distribution "${i.name}": did you mean ${i.near}?`,
  trailing: (i) => `Unexpected text after ${i.head}`,
  arity: (i) => `${i.signature} takes ${i.count} argument${i.count === 1 ? "" : "s"}, got ${i.got}`,
  arityAtLeast: (i) =>
    `${i.signature} takes at least ${i.count} argument${i.count === 1 ? "" : "s"}, got ${i.got}`,
  tooMany: (i) => `At most ${i.max} values`,
  weights: () => "Give a positive weight for every value or for none",
  needUnit: () => "Add a time unit (ms, s, min, h)",
  unknownUnit: (i) => `Unknown time unit "${i.unit}" (use ms, s, min, h)`,
  expMean: () => "exponential(mean) needs mean > 0",
  lognormal: () => "lognormal(mean, sd) needs mean > 0 and sd > 0",
  lognormalLog: () => "lognormal_log(mu, sigma) needs sigma > 0 and a representable mean",
  erlangK: (i) => `erlang(k, mean) needs a whole number of phases k from 1 to ${i.max}`,
  erlangMean: () => "erlang(k, mean) needs mean > 0",
  uniform: () => "uniform(min, max) needs min < max",
  triMinMax: () => "triangular(min, mode, max) needs min < max",
  triMode: () => "triangular(min, mode, max) needs min ≤ mode ≤ max",
  emptyCondition: () => "Enter a condition such as infected > 0",
  expectQuantity: () =>
    "Expected a variable, neighbors(state), neighbor_share(state) or similar(variable)",
  unknownQuantity: (i) =>
    i.near === null
      ? `Unknown function "${i.name}". Use neighbors, neighbor_share or similar`
      : `Unknown function "${i.name}": did you mean ${i.near}?`,
  expectComparison: (i) => `Expected <, <=, >, >=, = or != after ${i.head}`,
};

/** Words an issue with `text` (the editor's catalogue), or in English by default. */
export function exprMessage(issue: ExprIssue, text: ExprIssueText = ENGLISH): string {
  return (text[issue.code] as (i: ExprIssue) => string)(issue);
}
