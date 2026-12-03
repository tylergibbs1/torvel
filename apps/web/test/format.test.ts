import { describe, expect, it } from "vitest";
import type { KpiDefinition } from "../src/data/types.ts";
import { fmt, fmtSigned } from "../src/lib/format.ts";
import { compare, verdict } from "../src/lib/stats.ts";

describe("number formatting", () => {
  it("writes negatives with the minus sign, not a hyphen", () => {
    expect(fmt(-3.25, 1)).toBe("−3.3");
    expect(fmtSigned(-3.25, 1)).toBe("−3.3");
    expect(fmtSigned(2, 0)).toBe("+2");
    expect(fmt(-3.25, 1)).not.toContain("-");
  });
});

describe("verdict", () => {
  const est = (mean: number, half: number | null) => ({ n: 10, mean, sd: 1, half });
  const kpi = (objective: "maximize" | "minimize" | null) =>
    ({
      key: "wip",
      label: "WIP",
      unit: "",
      decimals: 1,
      definition: "",
      objective,
    }) as KpiDefinition;
  const max = {
    key: "wip",
    label: "",
    unit: "",
    decimals: 1,
    definition: "",
    objective: "maximize",
  } as const;
  const min = { ...max, objective: "minimize" } as const;

  it("decides only when the interval excludes zero, in the objective's direction", () => {
    expect(verdict(est(2, 1), max)).toBe("better");
    expect(verdict(est(2, 1), min)).toBe("worse");
    expect(verdict(est(-2, 1), min)).toBe("better");
    expect(verdict(est(0.5, 1), max)).toBe("unclear");
    expect(verdict(est(5, null), max)).toBe("unclear");
  });

  it("gives no verdict for a KPI without a declared objective, only the signed difference", () => {
    expect(compare(kpi(null), est(2, 1))).toEqual({ kind: "difference", difference: est(2, 1) });
    expect(compare(kpi("maximize"), est(2, 1))).toMatchObject({
      kind: "verdict",
      verdict: "better",
    });
  });
});
