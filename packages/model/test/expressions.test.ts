import type { Distribution } from "@unbuilt/contracts";
import { describe, expect, it } from "vitest";
import {
  completeExpression,
  formatDistribution,
  parseDistributionExpr,
  parseDurationExpr,
} from "../src/index.ts";

describe("expressions", () => {
  it("parses durations with unit aliases", () => {
    expect(parseDurationExpr("12 s")).toEqual({ ok: true, value: { value: 12, unit: "s" } });
    expect(parseDurationExpr("1.5minutes")).toEqual({
      ok: true,
      value: { value: 1.5, unit: "min" },
    });
    expect(parseDurationExpr("3", { defaultUnit: "h" })).toEqual({
      ok: true,
      value: { value: 3, unit: "h" },
    });
    expect(parseDurationExpr("3").ok).toBe(false);
  });

  it.each<[string, Distribution]>([
    ["5 min", { kind: "constant", value: 5, unit: "min" }],
    ["uniform(1, 2) s", { kind: "uniform", min: 1, max: 2, unit: "s" }],
    ["triangular(2, 3, 5) min", { kind: "triangular", min: 2, mode: 3, max: 5, unit: "min" }],
    ["triangular(2, 5, 3) min", { kind: "triangular", min: 2, mode: 3, max: 5, unit: "min" }],
    ["Exponential(6) MIN", { kind: "exponential", mean: 6, unit: "min" }],
    ["empirical(1:2, 3:1) h", { kind: "empirical", values: [1, 3], weights: [2, 1], unit: "h" }],
  ])("parses %j", (text, expected) => {
    expect(parseDistributionExpr(text)).toEqual({ ok: true, value: expected });
    expect(parseDistributionExpr(formatDistribution(expected))).toEqual({
      ok: true,
      value: expected,
    });
  });

  it.each([
    ["uniform(2, 1) s", "min < max"],
    ["uniform(1) s", "2 arguments"],
    ["normal(1, 2) s", "Unknown distribution"],
    ["uniform(1, 2) parsecs", "Unknown time unit"],
    ["uniform(1, 2", 'Expected ")"'],
    ["process.exit(1)", "Unexpected character"],
    ["-1 s", "Unexpected character"],
    ["empirical(1:1, 2) s", "weight for every"],
  ])("rejects %j", (text, message) => {
    const r = parseDistributionExpr(text);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toContain(message);
  });

  it("completes function names and units", () => {
    expect(completeExpression("tri")).toEqual(["triangular"]);
    expect(completeExpression("uniform(1, 2) m")).toEqual(["ms", "min"]);
  });
});
