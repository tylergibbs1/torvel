import { parseDistributionExpr } from "@torvel/model";
import { describe, expect, it } from "vitest";
import { readDistribution } from "../src/data/distribution.ts";

/**
 * The editor field and the model (CLI, MCP, persistence) read one expression language. Every
 * expression here must get the same verdict and, when valid, the same distribution from both.
 */
const VALID = [
  "12",
  "0",
  "constant(5)",
  "uniform(2, 4)",
  "triangular(1, 2, 6)",
  "triangular(4, 5, 7)",
  "exponential(3)",
  "exponential(0.5)",
  "lognormal(10, 4)",
  "lognormal_log(1, 0.5)",
  "erlang(3, 12)",
  "empirical(1, 2, 3)",
  "  triangular( 2 , 3 , 5 )  ",
  "TRIANGULAR(2, 3, 5)",
];

const INVALID = [
  "",
  "   ",
  "-1",
  "abc",
  "triangular",
  "triangular(1, 2",
  "triangular(4, 5, 7)triangle(1, 2, 3)",
  "triangle(1, 2, 3)",
  "normal(1, 2)",
  "uniform(2, 1)",
  "uniform(1)",
  "uniform(1, x)",
  "triangular(5, 1, 3)",
  "triangular(3, 3, 3)",
  "exponential(0)",
  "exponential(-1)",
  "lognormal(10)",
  "lognormal(10, 0)",
  "lognormal_log(0)",
  "lognormal_log(1, 0)",
  "erlang(2.5, 10)",
  "erlang(0, 10)",
  "erlang(1001, 10)",
  "erlang(2, 0)",
  "empirical()",
  "process.exit(1)",
];

describe("one expression language", () => {
  it.each(VALID)("%j: the field and the model read the same distribution", (text) => {
    const field = readDistribution(text, "min");
    const model = parseDistributionExpr(text, { defaultUnit: "min" });
    expect(field.ok, "field").toBe(true);
    expect(model.ok, "model").toBe(true);
    if (!field.ok || !model.ok) return;
    const { kind, unit } = model.value;
    expect(field.value.kind).toBe(kind);
    expect(field.value.unit).toBe(unit);
    for (const [key, value] of Object.entries(model.value))
      if (typeof value === "number")
        expect((field.value as Record<string, unknown>)[key], key).toBeCloseTo(value, 9);
  });

  it.each(INVALID)("%j: the field and the model both refuse it", (text) => {
    expect(readDistribution(text, "min").ok, "field").toBe(false);
    expect(parseDistributionExpr(text, { defaultUnit: "min" }).ok, "model").toBe(false);
  });
});
