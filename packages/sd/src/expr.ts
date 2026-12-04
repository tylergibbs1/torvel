/**
 * Equation syntax: the expression language of XMILE 1.0 (OASIS, 2015, §3.3), the open
 * system dynamics interchange standard, so imported equations need no translation.
 * Names are case-insensitive and spaces equal underscores (XMILE §3.2.1). The spellings of
 * Torvel's expression language (docs/expressions.md) read the same: `!=` is `<>` and `%` is MOD,
 * so a condition written for a router works in an equation.
 */

export type BinaryOp =
  | "+"
  | "-"
  | "*"
  | "/"
  | "^"
  | "mod"
  | "<"
  | "<="
  | ">"
  | ">="
  | "="
  | "<>"
  | "and"
  | "or";

export type Expr =
  | { readonly kind: "num"; readonly value: number }
  | { readonly kind: "ref"; readonly name: string }
  | { readonly kind: "unary"; readonly op: "-" | "+" | "not"; readonly arg: Expr }
  | { readonly kind: "binary"; readonly op: BinaryOp; readonly left: Expr; readonly right: Expr }
  | { readonly kind: "if"; readonly cond: Expr; readonly then: Expr; readonly else: Expr }
  /** `fn` is upper case: a builtin, or a lookup's canonical name upper-cased. */
  | { readonly kind: "call"; readonly fn: string; readonly args: readonly Expr[] };

export class ParseError extends Error {
  override readonly name = "ParseError";
  readonly offset: number;
  constructor(message: string, offset: number) {
    super(message);
    this.offset = offset;
  }
}

/** The key a name is compared by: lower case, runs of spaces and underscores as one `_`. */
export function canonical(name: string): string {
  return name
    .trim()
    .replace(/[\s_]+/g, "_")
    .toLowerCase();
}

type Token =
  | { readonly t: "num"; readonly value: number; readonly at: number }
  | { readonly t: "name"; readonly text: string; readonly quoted: boolean; readonly at: number }
  | { readonly t: "op"; readonly text: string; readonly at: number }
  | { readonly t: "end"; readonly at: number };

const NUMBER = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/;
const NAME = /^[A-Za-z_\u0080-￿][A-Za-z0-9_$\u0080-￿]*/;
const OPS = ["<=", ">=", "<>", "!=", "+", "-", "*", "/", "%", "^", "(", ")", ",", "<", ">", "="];

function tokenize(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i] as string;
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === "{") {
      const end = src.indexOf("}", i);
      if (end < 0) throw new ParseError("a comment { is never closed", i);
      i = end + 1;
      continue;
    }
    const rest = src.slice(i);
    const num = NUMBER.exec(rest);
    if (num) {
      out.push({ t: "num", value: Number(num[0]), at: i });
      i += num[0].length;
      continue;
    }
    if (ch === '"') {
      let text = "";
      let j = i + 1;
      for (; j < src.length && src[j] !== '"'; j++) {
        if (src[j] === "\\") {
          const next = src[j + 1];
          if (next !== '"' && next !== "\\" && next !== "n") {
            throw new ParseError('only \\", \\\\ and \\n may follow a backslash', j);
          }
          text += next === "n" ? " " : next;
          j++;
        } else text += src[j];
      }
      if (j >= src.length) throw new ParseError('a quoted name is never closed with "', i);
      out.push({ t: "name", text, quoted: true, at: i });
      i = j + 1;
      continue;
    }
    const name = NAME.exec(rest);
    if (name) {
      out.push({ t: "name", text: name[0], quoted: false, at: i });
      i += name[0].length;
      continue;
    }
    const op = OPS.find((o) => rest.startsWith(o));
    if (op === undefined) throw new ParseError(`unexpected character ${JSON.stringify(ch)}`, i);
    out.push({ t: "op", text: op, at: i });
    i += op.length;
  }
  out.push({ t: "end", at: src.length });
  return out;
}

const KEYWORDS = new Set(["and", "or", "not", "if", "then", "else", "mod"]);

class Parser {
  private i = 0;
  private readonly tokens: readonly Token[];
  constructor(tokens: readonly Token[]) {
    this.tokens = tokens;
  }

  private peek(): Token {
    return this.tokens[this.i] as Token;
  }
  private isOp(text: string): boolean {
    const t = this.peek();
    return t.t === "op" && t.text === text;
  }
  private isWord(word: string): boolean {
    const t = this.peek();
    return t.t === "name" && !t.quoted && t.text.toLowerCase() === word;
  }
  private expectOp(text: string): void {
    if (!this.isOp(text)) throw new ParseError(`expected ${text}`, this.peek().at);
    this.i++;
  }
  private expectWord(word: string): void {
    if (!this.isWord(word)) throw new ParseError(`expected ${word.toUpperCase()}`, this.peek().at);
    this.i++;
  }

  parseAll(): Expr {
    const e = this.expr();
    const t = this.peek();
    if (t.t !== "end") throw new ParseError("unexpected text after the expression", t.at);
    return e;
  }

  private binaryLevel(next: () => Expr, ops: Readonly<Record<string, BinaryOp>>): Expr {
    let left = next();
    for (;;) {
      const t = this.peek();
      const key = t.t === "op" ? t.text : t.t === "name" && !t.quoted ? t.text.toLowerCase() : "";
      const op = Object.hasOwn(ops, key) ? ops[key] : undefined;
      if (op === undefined) return left;
      this.i++;
      left = { kind: "binary", op, left, right: next() };
    }
  }

  private expr(): Expr {
    return this.binaryLevel(() => this.and(), { or: "or" });
  }
  private and(): Expr {
    return this.binaryLevel(() => this.equality(), { and: "and" });
  }
  private equality(): Expr {
    return this.binaryLevel(() => this.relational(), { "=": "=", "<>": "<>", "!=": "<>" });
  }
  private relational(): Expr {
    return this.binaryLevel(() => this.additive(), { "<": "<", "<=": "<=", ">": ">", ">=": ">=" });
  }
  private additive(): Expr {
    return this.binaryLevel(() => this.multiplicative(), { "+": "+", "-": "-" });
  }
  private multiplicative(): Expr {
    return this.binaryLevel(() => this.unary(), { "*": "*", "/": "/", mod: "mod", "%": "mod" });
  }
  private unary(): Expr {
    if (this.isOp("-") || this.isOp("+")) {
      const op = (this.peek() as { text: "-" | "+" }).text;
      this.i++;
      return { kind: "unary", op, arg: this.unary() };
    }
    if (this.isWord("not")) {
      this.i++;
      return { kind: "unary", op: "not", arg: this.unary() };
    }
    return this.power();
  }
  /** `^` binds tighter than unary minus and groups right to left (XMILE §3.3.1). */
  private power(): Expr {
    const base = this.primary();
    if (!this.isOp("^")) return base;
    this.i++;
    return { kind: "binary", op: "^", left: base, right: this.unary() };
  }
  private primary(): Expr {
    const t = this.peek();
    if (t.t === "num") {
      this.i++;
      return { kind: "num", value: t.value };
    }
    if (t.t === "op" && t.text === "(") {
      this.i++;
      const e = this.expr();
      this.expectOp(")");
      return e;
    }
    if (t.t === "name") {
      if (!t.quoted && t.text.toLowerCase() === "if") {
        this.i++;
        const cond = this.expr();
        this.expectWord("then");
        const then = this.expr();
        this.expectWord("else");
        return { kind: "if", cond, then, else: this.expr() };
      }
      if (!t.quoted && KEYWORDS.has(t.text.toLowerCase())) {
        throw new ParseError(`${t.text.toUpperCase()} cannot start a value`, t.at);
      }
      this.i++;
      if (this.isOp("(")) {
        this.i++;
        const args: Expr[] = [];
        if (!this.isOp(")")) {
          args.push(this.expr());
          while (this.isOp(",")) {
            this.i++;
            args.push(this.expr());
          }
        }
        this.expectOp(")");
        return { kind: "call", fn: canonical(t.text).toUpperCase(), args };
      }
      return { kind: "ref", name: canonical(t.text) };
    }
    throw new ParseError(t.t === "end" ? "the expression ends early" : "expected a value", t.at);
  }
}

/** Parses one equation; throws ParseError with the offset of the problem. */
export function parseExpr(source: string): Expr {
  return new Parser(tokenize(source)).parseAll();
}

/** Prints an expression back in XMILE syntax (fully parenthesised where needed). */
export function printExpr(e: Expr): string {
  switch (e.kind) {
    case "num":
      return String(e.value);
    case "ref":
      return e.name;
    case "unary":
      return e.op === "not" ? `NOT (${printExpr(e.arg)})` : `${e.op}(${printExpr(e.arg)})`;
    case "binary": {
      const op = e.op === "mod" || e.op === "and" || e.op === "or" ? e.op.toUpperCase() : e.op;
      return `(${printExpr(e.left)} ${op} ${printExpr(e.right)})`;
    }
    case "if":
      return `(IF ${printExpr(e.cond)} THEN ${printExpr(e.then)} ELSE ${printExpr(e.else)})`;
    case "call":
      return `${e.fn}(${e.args.map(printExpr).join(", ")})`;
  }
}
