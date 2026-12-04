import type { Distribution } from "@torvel/contracts";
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
    ["lognormal(10, 4) min", { kind: "lognormal", mean: 10, sd: 4, unit: "min" }],
    ["erlang(3, 12) s", { kind: "erlang", k: 3, mean: 12, unit: "s" }],
  ])("parses %j", (text, expected) => {
    expect(parseDistributionExpr(text)).toEqual({ ok: true, value: expected });
    expect(parseDistributionExpr(formatDistribution(expected))).toEqual({
      ok: true,
      value: expected,
    });
  });

  it.each([
    ["triangular(4, 5, 7)triangle(1, 2, 3)", "Unexpected text after triangular(4, 5, 7)"],
    ["triangular(4, 5, 7) min extra", "Unexpected text after triangular(4, 5, 7) min"],
    ["triangle(1, 2, 3) min", 'Unknown distribution "triangle": did you mean triangular?'],
    ["expo(5) min", 'Unknown distribution "expo": did you mean exponential?'],
  ])("says what is wrong with %j in the modeller's terms", (text, message) => {
    const r = parseDistributionExpr(text, { defaultUnit: "min" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toBe(message);
  });

  it.each([
    ["uniform(2, 1) s", "uniform(min, max) needs min < max"],
    ["uniform(1) s", "uniform(min, max) takes 2 arguments, got 1"],
    ["normal(1, 2) s", "Unknown distribution"],
    ["uniform(1, 2) parsecs", "Unknown time unit"],
    ["uniform(1, 2", 'Missing closing ")"'],
    ["process.exit(1)", "Unexpected character"],
    ["-1 s", "Durations cannot be negative"],
    ["empirical(1:1, 2) s", "weight for every"],
    ["lognormal(10) s", "takes 2 arguments, got 1"],
    ["lognormal(10, 0) s", "needs mean > 0 and sd > 0"],
    ["lognormal_log(0) s", "takes 2 arguments, got 1"],
    ["erlang(2.5, 10) s", "whole number of phases"],
    ["erlang(0, 10) s", "whole number of phases"],
    ["erlang(1001, 10) s", "from 1 to 1000"],
  ])("rejects %j", (text, message) => {
    const r = parseDistributionExpr(text);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toContain(message);
  });

  it("reads lognormal_log(mu, sigma) as log-space parameters and stores mean and sd", () => {
    const r = parseDistributionExpr("lognormal_log(1, 0.5) min");
    if (!r.ok || r.value.kind !== "lognormal") throw new Error("expected lognormal");
    expect(r.value.mean).toBeCloseTo(Math.exp(1.125), 12);
    expect(r.value.sd).toBeCloseTo(Math.exp(1.125) * Math.sqrt(Math.exp(0.25) - 1), 12);
    expect(formatDistribution(r.value)).toMatch(/^lognormal\(/);
    const negative = parseDistributionExpr("lognormal_log(-1, 0.5) h");
    expect(negative.ok && negative.value.kind === "lognormal" && negative.value.mean).toBeCloseTo(
      Math.exp(-0.875),
      12,
    );
    expect(parseDistributionExpr("lognormal(-1, 0.5) h").ok).toBe(false);
  });

  it("completes function names and units", () => {
    expect(completeExpression("logn")).toEqual(["lognormal", "lognormal_log"]);
    expect(completeExpression("tri")).toEqual(["triangular"]);
    expect(completeExpression("uniform(1, 2) m")).toEqual(["ms", "min"]);
  });
});
