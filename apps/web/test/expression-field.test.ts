import { Table } from "@torvel/contracts";
import { describe, expect, it } from "vitest";
import {
  applyCompletion,
  assignedValue,
  checkText,
  completionAt,
  docScope,
  guardVocabulary,
  scopeVocabulary,
  valueText,
} from "../src/data/expression.ts";
import { sampleDocument } from "../src/data/mock/sample-line.ts";
import type { ModelDocument } from "../src/data/types.ts";
import { en } from "../src/locales/en.gen.ts";
import { readEquation } from "../src/workspace/dynamics/fields.tsx";

const RATES = Table.parse({
  id: "rates",
  name: "Rates",
  columns: [
    { name: "size", type: "number" },
    { name: "minutes", type: "duration", unit: "min" },
  ],
  rows: [[1, 2]],
});

const doc: ModelDocument = {
  ...sampleDocument(),
  entityTypes: [{ id: "part", name: "Part", attributes: ["colour", "size"], numbers: ["size"] }],
  tables: [RATES],
};
const scope = docScope(doc);
const vocabulary = scopeVocabulary(scope);
const names = (text: string, caret = text.length) =>
  completionAt(text, caret, vocabulary)?.items.map((i) => i.name) ?? [];

describe("expression field", () => {
  it("types a router condition against the document's attributes and tables", () => {
    expect(checkText('size >= 3 and colour = "red"', scope, ["bool"])).toEqual({ ok: true });
    expect(checkText("size + 1", scope, ["bool"])).toEqual({
      ok: false,
      message: "This field takes a condition, not a number",
      offset: 0,
    });
    expect(checkText("sise > 1", scope, ["bool"])).toEqual({
      ok: false,
      message: 'No entity type has an attribute "sise": did you mean size?',
      offset: 0,
    });
    expect(checkText("size >", scope, ["bool"])).toMatchObject({ ok: false, offset: 6 });
    expect(checkText('lookup("rates", "size", size, "minutes") > 5 min', scope, ["bool"])).toEqual({
      ok: true,
    });
    expect(checkText('lookup("rate", "size", size, "minutes")', scope, ["duration"])).toEqual({
      ok: false,
      message: 'No table "rate": did you mean rates?',
      offset: 7,
    });
  });

  it("completes attributes, functions, tables and columns at the caret", () => {
    expect(names("s")).toEqual(["size", "sqrt"]);
    expect(names("col")).toEqual(["colour"]);
    expect(names('lookup("')).toEqual(["rates"]);
    expect(names('lookup("rates", "m')).toEqual(["minutes"]);
    expect(names('lookup("rates", "size", size, "')).toEqual(["size", "minutes"]);
    expect(names('"si')).toEqual([]);
    expect(names("size > 1 an")).toEqual(["and"]);
    // Mid-text: only the word before the caret is replaced.
    const text = "si > 1";
    const c = completionAt(text, 2, vocabulary);
    expect(c && applyCompletion(text, c, { name: "size", kind: "attribute" })).toEqual({
      text: "size > 1",
      caret: 4,
    });
    const f = completionAt("tri", 3, vocabulary);
    expect(f && applyCompletion("tri", f, { name: "triangular", kind: "function" })).toEqual({
      text: "triangular(",
      caret: 11,
    });
  });

  it("offers a statechart's states inside neighbors( and its variables elsewhere", () => {
    const v = guardVocabulary(["age"], ["Well", "Sick"]);
    expect(completionAt("neighbors(S", 11, v)?.items.map((i) => i.name)).toEqual(["Sick"]);
    expect(completionAt("a", 1, v)?.items.map((i) => i.name)).toEqual(["age", "and"]);
  });

  it("keeps a literal Assign value fixed and stores anything else as an expression", () => {
    expect(assignedValue("3")).toEqual({ kind: "fixed", value: 3 });
    expect(assignedValue("-2.5")).toEqual({ kind: "fixed", value: -2.5 });
    expect(assignedValue('"red"')).toEqual({ kind: "fixed", value: "red" });
    expect(assignedValue(" size * 2 ")).toEqual({ kind: "expression", expr: "size * 2" });
    for (const v of [
      { kind: "fixed", value: 3 },
      { kind: "fixed", value: -1 },
      { kind: "fixed", value: 'say "hi"' },
      { kind: "expression", expr: "size * 2" },
    ] as const)
      expect(assignedValue(valueText(v))).toEqual(v);
  });

  it("reads an equation, with the expression language's != and %", () => {
    expect(readEquation("IF stock != 0 THEN stock % 7 ELSE 0")).toEqual({ ok: true });
    expect(readEquation("births * (1")).toMatchObject({ ok: false, offset: 11 });
  });
});

describe("expression field wording", () => {
  // A field's helper line shows an error in two lines and a hint in one, beside a 280 px panel;
  // past that the text is cut off where nobody can read it, the error under its own suggestions.
  const fits = (prefix: RegExp, max: number) =>
    Object.entries(en)
      .filter(([key]) => prefix.test(key))
      .filter(([, text]) =>
        (typeof text === "string" ? [text] : Object.values(text)).some((form) => form.length > max),
      )
      .map(([key]) => key);

  it("keeps every expression error within the two lines of the helper", () => {
    expect(fits(/^expr\.(?!kind\.|suggestions)/, 80)).toEqual([]);
  });

  it("keeps the condition hint within one line", () => {
    expect(fits(/^dynamics\.conditionHint$/, 48)).toEqual([]);
  });
});
