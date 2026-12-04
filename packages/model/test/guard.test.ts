import { describe, expect, it } from "vitest";
import { type ConditionComparison, formatGuard, parseGuard } from "../src/index.ts";

const fail = (text: string) => {
  const r = parseGuard(text);
  return r.ok ? null : { message: r.message, offset: r.offset };
};

describe("statechart conditions in the expression language", () => {
  it("reads every quantity and operator, and formats back to the same text", () => {
    const text =
      "infected > 0 and neighbors() >= 2 and neighbor_share(Sick) < 0.5 and similar(Group2) != -1 and age <= 3 and x = 1";
    const r = parseGuard(text);
    expect(r.ok && r.value).toEqual([
      { quantity: { kind: "variable", name: "infected" }, op: ">", value: 0 },
      { quantity: { kind: "neighbors", measure: "count" }, op: ">=", value: 2 },
      { quantity: { kind: "neighbors", state: "Sick", measure: "fraction" }, op: "<", value: 0.5 },
      { quantity: { kind: "similarNeighbors", variable: "Group2" }, op: "!=", value: -1 },
      { quantity: { kind: "variable", name: "age" }, op: "<=", value: 3 },
      { quantity: { kind: "variable", name: "x" }, op: "=", value: 1 },
    ]);
    expect(r.ok && formatGuard(r.value)).toBe(text);
  });

  it("loads every stored condition unchanged: format, then read, gives the same comparisons", () => {
    const stored: ConditionComparison[][] = [
      [{ quantity: { kind: "variable", name: "if" }, op: ">", value: 1e-7 }],
      [{ quantity: { kind: "neighbors", state: "then", measure: "count" }, op: "=", value: 0 }],
      [{ quantity: { kind: "similarNeighbors", variable: "or" }, op: ">=", value: -2.5e21 }],
      [
        { quantity: { kind: "neighbors", measure: "fraction" }, op: "<", value: 0.25 },
        { quantity: { kind: "variable", name: "_x2" }, op: "!=", value: 3 },
      ],
    ];
    for (const all of stored)
      expect(parseGuard(formatGuard(all))).toEqual({ ok: true, value: all });
  });

  it("says what is wrong and where, in the language's words", () => {
    expect(fail("")).toMatchObject({ offset: 0 });
    expect(fail("infected 3")).toEqual({
      message: 'Unexpected "3": expected an operator or the end',
      offset: 9,
    });
    expect(fail("neighbours(Sick) > 1")?.message).toBe(
      'Unknown function "neighbours": did you mean neighbors?',
    );
    expect(fail("count(Sick) > 1")?.message).toBe(
      'Unknown function "count". Use neighbors, neighbor_share or similar',
    );
    expect(fail("x > y")).toEqual({
      message: "Compare with a number, such as 2 or 0.5",
      offset: 4,
    });
    expect(fail("x > 1 and (y > 2 or z < 1)")).toMatchObject({ offset: 11 });
    expect(fail("x > 1 and not y > 2")?.message).toMatch(/^A statechart condition is comparisons/);
    expect(fail("similar() > 0")?.message).toBe(
      "similar takes one variable name, such as similar(group)",
    );
    expect(fail("neighbors(Sick, Well) > 0")).toMatchObject({ offset: 16 });
    expect(fail("x > 2 s")?.message).toBe("Compare with a number, such as 2 or 0.5");
  });
});
