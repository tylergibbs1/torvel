import { EXPRESSION_KEYWORDS, type TimeUnit } from "@torvel/contracts";
import {
  type BinaryOp,
  type Expr,
  isComparison,
  NEG_PRECEDENCE,
  NOT_PRECEDENCE,
  PRECEDENCE,
} from "./ast.ts";
import { ExpressionError, type LocatedIssue } from "./issues.ts";

// Tokenizer and precedence-climbing parser for the grammar in docs/expressions.md.

export const MAX_EXPRESSION_LENGTH = 4000;
export const MAX_EXPRESSION_DEPTH = 64;

/** Time units a number may carry, by every spelling the duration fields accept. */
export const UNIT_SPELLINGS: Readonly<Record<string, TimeUnit>> = {
  ms: "ms",
  millisecond: "ms",
  milliseconds: "ms",
  s: "s",
  sec: "s",
  secs: "s",
  second: "s",
  seconds: "s",
  min: "min",
  mins: "min",
  minute: "min",
  minutes: "min",
  h: "h",
  hr: "h",
  hrs: "h",
  hour: "h",
  hours: "h",
};

type Punct = "(" | ")" | ",";
type Token =
  | { readonly kind: "num"; readonly value: number; readonly raw: string; readonly at: number }
  | { readonly kind: "ident"; readonly name: string; readonly at: number; readonly end: number }
  /** A backtick-quoted name: never a keyword, a function or a unit. */
  | { readonly kind: "quoted"; readonly name: string; readonly at: number; readonly end: number }
  | { readonly kind: "str"; readonly value: string; readonly at: number; readonly end: number }
  | { readonly kind: "op"; readonly value: BinaryOp; readonly at: number }
  | { readonly kind: "punct"; readonly value: Punct; readonly at: number };

const SYMBOL_OPS = ["<=", ">=", "!=", "<", ">", "=", "+", "-", "*", "/", "%", "^"] as const;
const NUMBER = /(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/y;
const IDENT = /[A-Za-z_][A-Za-z0-9_]*/y;

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < text.length) {
    const c = text[i] as string;
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    NUMBER.lastIndex = i;
    const num = NUMBER.exec(text);
    if (num) {
      const value = Number(num[0]);
      if (!Number.isFinite(value))
        throw new ExpressionError({ code: "badNumber", text: num[0] }, i);
      tokens.push({ kind: "num", value, raw: num[0], at: i });
      i += num[0].length;
      continue;
    }
    IDENT.lastIndex = i;
    const id = IDENT.exec(text);
    if (id) {
      const name = id[0];
      const word = name === "and" || name === "or" ? name : null;
      if (word) tokens.push({ kind: "op", value: word, at: i });
      else tokens.push({ kind: "ident", name, at: i, end: i + name.length });
      i += name.length;
      continue;
    }
    if (c === '"' || c === "`") {
      const quoted = readQuoted(text, i, c);
      tokens.push(
        c === '"'
          ? { kind: "str", value: quoted.value, at: i, end: quoted.end }
          : { kind: "quoted", name: quoted.value, at: i, end: quoted.end },
      );
      i = quoted.end;
      continue;
    }
    if (c === "(" || c === ")" || c === ",") {
      tokens.push({ kind: "punct", value: c, at: i });
      i++;
      continue;
    }
    const op = SYMBOL_OPS.find((o) => text.startsWith(o, i));
    if (op === undefined) throw new ExpressionError({ code: "unexpectedChar", char: c }, i);
    tokens.push({ kind: "op", value: op, at: i });
    i += op.length;
  }
  return tokens;
}

/** `"…"` with `\"` and `\\` escapes, or a backtick name (no escapes, not empty). */
function readQuoted(text: string, at: number, quote: '"' | "`"): { value: string; end: number } {
  let value = "";
  for (let i = at + 1; i < text.length; i++) {
    const c = text[i] as string;
    if (c === quote) {
      if (quote === "`" && value.length === 0)
        throw new ExpressionError({ code: "unclosedName" }, at);
      return { value, end: i + 1 };
    }
    if (quote === '"' && c === "\\" && (text[i + 1] === '"' || text[i + 1] === "\\")) {
      value += text[i + 1];
      i++;
    } else value += c;
  }
  throw new ExpressionError({ code: quote === '"' ? "unclosedString" : "unclosedName" }, at);
}

const describe = (t: Token): string => {
  switch (t.kind) {
    case "num":
      return t.raw;
    case "ident":
      return t.name;
    case "quoted":
      return `\`${t.name}\``;
    case "str":
      return `"${t.value}"`;
    case "op":
    case "punct":
      return t.value;
  }
};

const tokenEnd = (t: Token): number => {
  switch (t.kind) {
    case "num":
      return t.at + t.raw.length;
    case "ident":
    case "quoted":
    case "str":
      return t.end;
    case "op":
      return t.at + t.value.length;
    case "punct":
      return t.at + 1;
  }
};

class Parser {
  private i = 0;
  private depth = 0;
  private readonly tokens: readonly Token[];
  private readonly length: number;

  constructor(tokens: readonly Token[], length: number) {
    this.tokens = tokens;
    this.length = length;
  }

  private peek(): Token | undefined {
    return this.tokens[this.i];
  }

  /** The offset just past the last token read. */
  private lastEnd(): number {
    const t = this.tokens[this.i - 1];
    return t === undefined ? 0 : tokenEnd(t);
  }

  private fail(expected: string): never {
    const t = this.peek();
    if (t === undefined)
      throw new ExpressionError({ code: "unexpectedEnd", expected }, this.length);
    throw new ExpressionError({ code: "unexpectedToken", found: describe(t), expected }, t.at);
  }

  private isWord(word: string): boolean {
    const t = this.peek();
    return t?.kind === "ident" && t.name === word;
  }

  private expectWord(word: string): void {
    if (!this.isWord(word)) this.fail(`"${word}"`);
    this.i++;
  }

  private isPunct(p: Punct): boolean {
    const t = this.peek();
    return t?.kind === "punct" && t.value === p;
  }

  private expectPunct(p: Punct, expected: string): void {
    if (!this.isPunct(p)) this.fail(expected);
    this.i++;
  }

  top(): Expr {
    if (this.tokens.length === 0) throw new ExpressionError({ code: "empty" }, 0);
    const e = this.expr(0);
    if (this.peek() !== undefined) this.fail("an operator or the end");
    return e;
  }

  /** An expression whose binary operators all bind tighter than `min`. */
  expr(min: number): Expr {
    const start = this.peek()?.at ?? this.length;
    if (++this.depth > MAX_EXPRESSION_DEPTH)
      throw new ExpressionError({ code: "tooDeep", max: MAX_EXPRESSION_DEPTH }, start);
    let left = this.prefix();
    for (;;) {
      const t = this.peek();
      if (t?.kind !== "op") break;
      const op = t.value;
      const p = PRECEDENCE[op];
      if (p <= min) break;
      this.i++;
      // `^` is right-associative; every other operator is left-associative.
      const right = this.expr(op === "^" ? p - 1 : p);
      left = { kind: "binary", op, left, right, span: { start, end: this.lastEnd() } };
      const after = this.peek();
      if (isComparison(op) && after?.kind === "op" && isComparison(after.value))
        throw new ExpressionError({ code: "chainedComparison" }, after.at);
    }
    this.depth--;
    return left;
  }

  private prefix(): Expr {
    const t = this.peek();
    if (t === undefined) return this.fail("a value");
    const start = t.at;
    if (t.kind === "op" && t.value === "-") {
      this.i++;
      const operand = this.expr(NEG_PRECEDENCE);
      return { kind: "unary", op: "-", operand, span: { start, end: this.lastEnd() } };
    }
    if (t.kind === "ident" && t.name === "not") {
      this.i++;
      const operand = this.expr(NOT_PRECEDENCE);
      return { kind: "unary", op: "not", operand, span: { start, end: this.lastEnd() } };
    }
    if (t.kind === "ident" && t.name === "if") {
      this.i++;
      const test = this.expr(0);
      this.expectWord("then");
      const yes = this.expr(0);
      this.expectWord("else");
      const no = this.expr(0);
      return { kind: "if", test, yes, no, span: { start, end: this.lastEnd() } };
    }
    return this.atom();
  }

  private atom(): Expr {
    const t = this.peek();
    if (t === undefined) return this.fail("a value");
    const start = t.at;
    switch (t.kind) {
      case "num": {
        this.i++;
        const u = this.peek();
        const unit = u?.kind === "ident" ? UNIT_SPELLINGS[u.name.toLowerCase()] : undefined;
        if (unit === undefined)
          return { kind: "number", value: t.value, span: { start, end: this.lastEnd() } };
        this.i++;
        return { kind: "duration", value: t.value, unit, span: { start, end: this.lastEnd() } };
      }
      case "str":
        this.i++;
        return { kind: "string", value: t.value, span: { start, end: t.end } };
      case "quoted":
        this.i++;
        return { kind: "name", name: t.name, span: { start, end: t.end } };
      case "ident": {
        if (t.name === "true" || t.name === "false") {
          this.i++;
          return { kind: "bool", value: t.name === "true", span: { start, end: t.end } };
        }
        if (EXPRESSION_KEYWORDS.has(t.name)) return this.fail("a value");
        this.i++;
        if (!this.isPunct("(")) return { kind: "name", name: t.name, span: { start, end: t.end } };
        this.i++;
        const args: Expr[] = [];
        if (!this.isPunct(")")) {
          do args.push(this.expr(0));
          while (this.isPunct(",") && ++this.i);
        }
        this.expectPunct(")", '"," or ")"');
        return { kind: "call", fn: t.name, args, span: { start, end: this.lastEnd() } };
      }
      case "punct":
        if (t.value !== "(") return this.fail("a value");
        this.i++;
        {
          const inner = this.expr(0);
          this.expectPunct(")", '")"');
          return inner;
        }
      case "op":
        return this.fail("a value");
    }
  }
}

export type ParseOutcome =
  | { readonly ok: true; readonly expr: Expr }
  | ({ readonly ok: false; readonly message: string } & LocatedIssue);

/** Parses expression text into a syntax tree, or the first issue with its offset. */
export function parseExpression(text: string): ParseOutcome {
  try {
    if (text.length > MAX_EXPRESSION_LENGTH)
      throw new ExpressionError({ code: "tooLong", max: MAX_EXPRESSION_LENGTH }, 0);
    return { ok: true, expr: new Parser(tokenize(text), text.length).top() };
  } catch (err) {
    if (err instanceof ExpressionError) return { ok: false, message: err.message, ...err.located };
    throw err;
  }
}
