import { describe, expect, it } from "vitest";
import { compileSd, parseUnits, runSd, SdModel, type SdModelInput } from "../src/index.ts";
import { compiled, issuesOf, sir } from "./models.ts";

const base = (over: Partial<SdModelInput>): SdModelInput => ({
  time: { start: 0, stop: 10, dt: 1, units: "day" },
  ...over,
});

const codes = (input: SdModelInput) => issuesOf(input).map((i) => [i.code, i.path]);

describe("model checks", () => {
  it("accepts the reference models with no issue", () => {
    expect(issuesOf(sir(0.25))).toEqual([]);
  });

  it("reports syntax errors with where they are", () => {
    const issues = issuesOf(base({ auxes: [{ name: "a", equation: "1 + * 2" }] }));
    expect(issues).toEqual([
      { code: "syntax", path: "auxes.a.equation", message: "expected a value at character 5" },
    ]);
  });

  it("reports unknown names, unknown functions and wrong arity", () => {
    expect(
      codes(
        base({
          auxes: [
            { name: "a", equation: "missing + 1" },
            { name: "b", equation: "FOO(1)" },
            { name: "c", equation: "DELAY1(1)" },
            { name: "d", equation: "DELAYN(a, 2, a)" },
          ],
        }),
      ),
    ).toEqual([
      ["unknown_name", "auxes.a.equation"],
      ["unknown_function", "auxes.b.equation"],
      ["arity", "auxes.c.equation"],
      ["not_constant", "auxes.d.equation"],
    ]);
  });

  it("reports duplicate and reserved names, case-insensitively", () => {
    expect(
      codes(
        base({
          auxes: [
            { name: "Rate", equation: 1 },
            { name: "rate", equation: 2 },
            { name: "Time", equation: 3 },
          ],
        }),
      ),
    ).toEqual([
      ["duplicate_name", "auxes.rate.equation"],
      ["reserved_name", "auxes.Time.equation"],
    ]);
  });

  it("refuses inflows that are not flows and flows that feed one side twice", () => {
    expect(
      codes(
        base({
          stocks: [
            { name: "A", initial: 0, inflows: ["f", "x"] },
            { name: "B", initial: 0, inflows: ["f"] },
          ],
          flows: [{ name: "f", equation: 1 }],
          auxes: [{ name: "x", equation: 1 }],
        }),
      ),
    ).toEqual([
      ["not_a_flow", "stocks.A.inflows"],
      ["flow_twice", "stocks.B.inflows"],
    ]);
  });

  it("finds an algebraic loop, but allows a loop through a delay", () => {
    const loop = issuesOf(
      base({
        auxes: [
          { name: "a", equation: "b + 1" },
          { name: "b", equation: "a * 2" },
        ],
      }),
    );
    expect(loop.map((i) => i.code)).toEqual(["algebraic_loop"]);
    expect(loop[0]?.message).toContain("a → b → a");
    const delayed = base({
      auxes: [
        { name: "a", equation: "SMTH1(b, 2, 0) + 1" },
        { name: "b", equation: "a * 0.5" },
      ],
    });
    expect(issuesOf(delayed)).toEqual([]);
    // Equilibrium a = 0.5·a + 1 → a = 2; the smooth starts at 0, so a(0) = 1 and rises.
    const run = runSd(compiled(delayed));
    expect(run.ok && run.result.series.a?.[0]).toBe(1);
  });

  it("asks for an initial value when initial values loop through a delay", () => {
    const issues = issuesOf(
      base({
        auxes: [
          { name: "a", equation: "SMTH1(b, 2) + 1" },
          { name: "b", equation: "a * 0.5" },
        ],
      }),
    );
    expect(issues.map((i) => i.code)).toEqual(["initial_loop"]);
  });

  it("refuses a step that does not divide the run", () => {
    expect(codes(base({ time: { start: 0, stop: 10, dt: 3, units: "day" } }))).toEqual([
      ["time", "time.dt"],
    ]);
  });

  it("rejects an invalid shape at the boundary", () => {
    expect(SdModel.safeParse({ time: { start: 5, stop: 1, dt: 1 } }).success).toBe(false);
    const unsorted = {
      name: "t",
      points: [
        [1, 0],
        [0, 1],
      ],
    };
    expect(SdModel.safeParse({ time: { stop: 1, dt: 1 }, lookups: [unsorted] }).success).toBe(
      false,
    );
    expect(
      SdModel.safeParse({ time: { stop: 1, dt: 1 }, auxes: [{ name: "1x", equation: 1 }] }).success,
    ).toBe(false);
  });

  it("refuses overrides that are not parameters", () => {
    const result = compileSd(SdModel.parse(sir(0.25)), { Infected: 3, contact_rate: 0.2 });
    expect(result.ok ? [] : result.issues.map((i) => i.path)).toEqual(["overrides.Infected"]);
  });
});

describe("units", () => {
  it("reads products, quotients, powers and time aliases", () => {
    expect([...parseUnits("people/Days")]).toEqual([
      ["people", 1],
      ["day", -1],
    ]);
    expect([...parseUnits("1/(person*yr)")]).toEqual([
      ["person", -1],
      ["year", -1],
    ]);
    expect([...parseUnits("m^2*s^-1")]).toEqual([
      ["m", 2],
      ["second", -1],
    ]);
    expect(parseUnits("Dmnl").size).toBe(0);
  });

  it("finds a flow in the wrong units for its stock and an inconsistent equation", () => {
    const issues = issuesOf(
      base({
        stocks: [{ name: "Backlog", initial: 0, inflows: ["orders"], units: "orders" }],
        flows: [{ name: "orders", equation: "demand + staff", units: "orders/week" }],
        parameters: [
          { name: "demand", value: 5, units: "orders/week" },
          { name: "staff", value: 2, units: "people" },
        ],
      }),
    );
    expect(issues.map((i) => [i.path, i.message])).toEqual([
      ["flows.orders.units", "orders is in orders/week but Backlog needs orders/day"],
      ["flows.orders.equation", "cannot add: orders/week vs people"],
    ]);
  });

  it("checks delay times and transcendental arguments", () => {
    const issues = issuesOf(
      base({
        auxes: [
          { name: "a", equation: "DELAY1(x, x)", units: "widgets" },
          { name: "b", equation: "EXP(x)" },
        ],
        parameters: [{ name: "x", value: 1, units: "widgets" }],
      }),
    );
    expect(issues.map((i) => i.message)).toEqual([
      "DELAY1 delay time: widgets vs day",
      "EXP needs a dimensionless argument, got widgets",
    ]);
  });
});
