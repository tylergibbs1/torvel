import { Model, type TimeUnit } from "@torvel/contracts";
import { evaluate, MISSING, Pcg32, substream } from "@torvel/engine";
import { describe, expect, it } from "vitest";
import {
  type BinaryOp,
  checkExpression,
  type Expr,
  type ExprScope,
  type ExprType,
  lowerExpression,
  MAX_EXPRESSION_DEPTH,
  modelScope,
  parseExpression,
  parseTimingExpr,
  printExpression,
} from "../src/index.ts";

// The expression language of docs/expressions.md, tested at its entry points: parse, print,
// check, and evaluation of the lowered form by the engine.

const span = { start: 0, end: 0 };
/** The tree without source positions, so a reprinted tree compares equal. */
function shape(e: Expr): unknown {
  switch (e.kind) {
    case "unary":
      return { k: e.kind, op: e.op, a: shape(e.operand) };
    case "binary":
      return { k: e.kind, op: e.op, l: shape(e.left), r: shape(e.right) };
    case "if":
      return { k: e.kind, t: shape(e.test), a: shape(e.yes), b: shape(e.no) };
    case "call":
      return { k: e.kind, fn: e.fn, args: e.args.map(shape) };
    default: {
      const { span: _span, ...rest } = e;
      return rest;
    }
  }
}

const OPS: readonly BinaryOp[] = [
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
];
const NAMES = ["weight", "Grade", "_x", "and", "if", "min", "s", "two words", "été"];
const STRINGS = ["", "A", 'say "hi"', "back\\slash", "tab\there", "unicode ✓"];
const UNITS: readonly TimeUnit[] = ["ms", "s", "min", "h"];

/** A random syntax tree: every node kind, awkward names and strings, nested to `depth`. */
function randomExpr(rng: Pcg32, depth: number): Expr {
  const pick = <T>(xs: readonly T[]): T => xs[rng.nextU32() % xs.length] as T;
  const num = () => pick([0, 1, 2.5, 0.1, 1e-7, 123456789, 1e21, rng.nextOpen01() * 1000, 5e-324]);
  const leaf = rng.nextU32() % 6;
  if (depth <= 0 || leaf === 0) {
    switch (rng.nextU32() % 5) {
      case 0:
        return { kind: "number", value: num(), span };
      case 1:
        return { kind: "duration", value: num(), unit: pick(UNITS), span };
      case 2:
        return { kind: "string", value: pick(STRINGS), span };
      case 3:
        return { kind: "bool", value: rng.nextU32() % 2 === 0, span };
      default:
        return { kind: "name", name: pick(NAMES), span };
    }
  }
  const sub = () => randomExpr(rng, depth - 1);
  switch (rng.nextU32() % 5) {
    case 0:
      return { kind: "unary", op: pick(["-", "not"] as const), operand: sub(), span };
    case 1:
    case 2:
      return { kind: "binary", op: pick(OPS), left: sub(), right: sub(), span };
    case 3:
      return { kind: "if", test: sub(), yes: sub(), no: sub(), span };
    default: {
      const args = Array.from({ length: rng.nextU32() % 4 }, sub);
      return { kind: "call", fn: pick(["min", "lookup", "now", "f_2"]), args, span };
    }
  }
}

describe("parse and print", () => {
  it("parse(print(e)) is e for 5,000 random trees (property)", () => {
    const rng = substream(2026, "expr", "property");
    for (let i = 0; i < 5000; i++) {
      const tree = randomExpr(rng, 1 + (i % 6));
      const text = printExpression(tree);
      const back = parseExpression(text);
      if (!back.ok) throw new Error(`${text}: ${back.message} at ${back.offset}`);
      expect(shape(back.expr), text).toEqual(shape(tree));
      expect(printExpression(back.expr)).toBe(text);
    }
  });

  it("print(parse(t)) parses back to the same tree for hand-written text", () => {
    for (const text of [
      "a - (b - c)",
      "(a - b) - c",
      "-2^2",
      "(-2)^2",
      "2^3^2",
      "not a = b and c or d",
      "1 + if x then 2 else 3",
      "if a then if b then 1 else 2 else 3",
      "x * 2 min + 30s",
      "`and` + `two words`",
      'lookup("orders", "sku", sku, "due", 4 h)',
      "--x",
    ]) {
      const first = parseExpression(text);
      if (!first.ok) throw new Error(`${text}: ${first.message}`);
      const again = parseExpression(printExpression(first.expr));
      if (!again.ok) throw new Error(`${text}: ${again.message}`);
      expect(shape(again.expr), text).toEqual(shape(first.expr));
    }
  });

  it("reads precedence and associativity as documented", () => {
    const p = (t: string) => {
      const r = parseExpression(t);
      return r.ok ? printExpression(r.expr) : r.message;
    };
    expect(p("1 + 2 * 3")).toBe("1 + 2 * 3");
    expect(p("(1 + 2) * 3")).toBe("(1 + 2) * 3");
    expect(p("a or (b and c)")).toBe("a or b and c");
    expect(p("((a or b)) and c")).toBe("(a or b) and c");
    expect(p("-(2^2)")).toBe("-2^2");
    expect(p("2^(3^2)")).toBe("2^3^2");
    expect(p("1.5minutes")).toBe("1.5 min");
  });

  it.each<[string, string, number]>([
    ["", "empty", 0],
    ["a <", "unexpectedEnd", 3],
    ["a < b < c", "chainedComparison", 6],
    ["a $ b", "unexpectedChar", 2],
    ['"open', "unclosedString", 0],
    ["`", "unclosedName", 0],
    ["1e999", "badNumber", 0],
    ["f(1, 2", "unexpectedEnd", 6],
    ["if a then b", "unexpectedEnd", 11],
    ["a b", "unexpectedToken", 2],
    ["then", "unexpectedToken", 0],
    ["(1))", "unexpectedToken", 3],
  ])("refuses %j with %s at offset %d", (text, code, offset) => {
    const r = parseExpression(text);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.issue.code).toBe(code);
    expect(r.offset).toBe(offset);
    expect(r.message.length).toBeGreaterThan(0);
  });

  it("refuses nesting deeper than the limit, and text that is too long", () => {
    const deep = `${"(".repeat(MAX_EXPRESSION_DEPTH + 1)}1${")".repeat(MAX_EXPRESSION_DEPTH + 1)}`;
    expect(parseExpression(deep)).toMatchObject({ ok: false, issue: { code: "tooDeep" } });
    expect(parseExpression("1+".repeat(2001))).toMatchObject({
      ok: false,
      issue: { code: "tooLong" },
    });
  });
});

const MODEL = Model.parse({
  entityTypes: [
    {
      id: "part",
      name: "Part",
      attributes: {
        weight: { type: "number", default: 0 },
        sku: { type: "string", default: "" },
        mixed: { type: "number", default: 0 },
      },
    },
    {
      id: "crate",
      name: "Crate",
      attributes: {
        weight: { type: "number", default: 0 },
        mixed: { type: "string", default: "" },
      },
    },
  ],
  tables: [
    {
      id: "orders",
      name: "Orders",
      columns: [
        { name: "sku", type: "string" },
        { name: "due", type: "duration", unit: "h" },
        { name: "qty", type: "number" },
      ],
      rows: [
        ["a1", 2, 10],
        ["b2", 0.5, 3],
        ["a1", 9, 99],
      ],
    },
  ],
});
const SCOPE: ExprScope = modelScope(MODEL);

describe("types", () => {
  it.each<[string, ExprType]>([
    ["weight * 2", "number"],
    ["weight * 2 min", "duration"],
    ["30 s + 1 min", "duration"],
    ["(30 s + 1 min) / 1 s", "number"],
    ['weight > 10 and sku = "a1"', "bool"],
    ["if weight > 1 then 2 min else 30 s", "duration"],
    ['lookup("orders", "sku", sku, "due")', "duration"],
    ['lookup("orders", "sku", sku, "qty", 0)', "number"],
    ["exponential(5 min)", "duration"],
    ["erlang(3, 12)", "number"],
    ["min(1 s, 2 s, 3 s)", "duration"],
    ["now() / 1 h", "number"],
  ])("%s is %s", (text, type) => {
    const r = checkExpression(text, SCOPE, [type]);
    expect(r).toMatchObject({ ok: true, type });
  });

  it.each<[string, string, number]>([
    ["weight + 1 min", "operandTypes", 0],
    ["sku > 1", "operandTypes", 0],
    ["wieght * 2", "unknownName", 0],
    ["mixed = 1", "conflictingAttribute", 0],
    ["if weight then 1 else 2", "fieldType", 3],
    ["if weight > 1 then 1 else 2 s", "branchTypes", 26],
    ["frobnicate(1)", "unknownFunction", 0],
    ["uniform(1)", "arity", 0],
    ["uniform(1, 2 s)", "argType", 0],
    ['lookup("order", "sku", sku, "due")', "unknownTable", 7],
    ['lookup("orders", "skus", sku, "due")', "unknownColumn", 17],
    ['lookup("orders", "sku", weight, "due")', "argType", 0],
    ['lookup(orders, "sku", sku, "due")', "literalArg", 7],
    ["weight", "fieldType", 0],
  ])("refuses %j with %s at offset %d", (text, code, offset) => {
    const r = checkExpression(text, SCOPE, ["bool"]);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.issue.code).toBe(code);
    expect(r.offset).toBe(offset);
  });

  it("refuses attributes in fields without an entity", () => {
    const r = checkExpression("weight * 2", modelScope(MODEL, false), ["number"]);
    expect(r).toMatchObject({ ok: false, issue: { code: "noEntity", name: "weight" } });
  });
});

describe("evaluation", () => {
  const lowering = {
    scope: SCOPE,
    attrIndexByType: (name: string) =>
      MODEL.entityTypes.map((t) => {
        const i = Object.keys(t.attributes).indexOf(name);
        return i < 0 ? null : i;
      }),
  };
  const run = (text: string, attrs: (number | string)[], type = 0, now = 0) => {
    const r = checkExpression(text, SCOPE, ["number", "duration", "string", "bool"]);
    if (!r.ok) throw new Error(r.message);
    const entity = { type, attrs } as unknown as Parameters<typeof evaluate>[1]["entity"];
    return evaluate(
      lowerExpression(r.expr, lowering),
      { entity, now, rng: new Pcg32(1, 2, 3, 4) },
      "t",
    );
  };

  it("computes with units in milliseconds", () => {
    expect(run("weight * 2 min + 30 s", [3, "x", 0])).toBe(390_000);
    expect(run("(now() + 2 h) / 1 h", [0, "", 0], 0, 1_800_000)).toBe(2.5);
    expect(run("2^10 + 7 % 4 - abs(-1)", [0, "", 0])).toBe(1026);
    expect(run("round(2.5) + round(3.5)", [0, "", 0])).toBe(6);
  });

  it("looks values up, first row first, with a default", () => {
    expect(run('lookup("orders", "sku", sku, "due")', [0, "a1", 0])).toBe(7_200_000);
    expect(run('lookup("orders", "sku", sku, "qty", -1)', [0, "zz", 0])).toBe(-1);
    expect(run('lookup("orders", "sku", sku, "qty")', [0, "zz", 0])).toBe(MISSING);
  });

  it("reads a missing attribute as missing, and a condition on it does not hold", () => {
    expect(run('sku = "a1"', [0], 1)).toBe(MISSING);
    expect(run('weight > 1 or sku = "a1"', [5], 1)).toBe(true);
    expect(run('weight < 1 and sku = "a1"', [5], 1)).toBe(false);
  });

  it("draws from the field's stream, a fixed number of uniforms per call", () => {
    const a = run("exponential(10) + uniform(0, 1)", [0, "", 0]);
    const b = run("exponential(10) + uniform(0, 1)", [0, "", 0]);
    expect(a).toBe(b);
    expect(typeof a).toBe("number");
  });
});

describe("time fields", () => {
  it("keep distributions as distributions and read other expressions per entity", () => {
    expect(parseTimingExpr("triangular(2, 3, 5)", { defaultUnit: "min" })).toMatchObject({
      ok: true,
      value: { kind: "triangular" },
    });
    expect(parseTimingExpr("base_time * (1 + 0.1 * rework)", { defaultUnit: "min" })).toEqual({
      ok: true,
      value: { kind: "expression", expr: "base_time * (1 + 0.1 * rework)", unit: "min" },
    });
  });

  it("word misspelt or invalid distributions as the distribution form does", () => {
    expect(parseTimingExpr("triangle(1, 2, 3)", { defaultUnit: "s" })).toMatchObject({
      ok: false,
      issue: { code: "unknownNear", near: "triangular" },
    });
    expect(parseTimingExpr("uniform(3, 1)", { defaultUnit: "s" })).toMatchObject({
      ok: false,
      issue: { code: "uniform" },
    });
  });
});
