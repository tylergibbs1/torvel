import { describe, expect, it } from "vitest";
import type { KpiDefinition } from "../src/data/types.ts";
import { fmt, fmtSigned } from "../src/lib/format.ts";
import {
  deltaUnit,
  intervalDecimals,
  quantity,
  signedInterval,
  signedQuantity,
} from "../src/lib/quantity.ts";
import { judgeKpi } from "../src/lib/stats.ts";

describe("number formatting", () => {
  it("writes negatives with the minus sign, not a hyphen", () => {
    expect(fmt(-3.25, 1)).toBe("−3.3");
    expect(fmtSigned(-3.25, 1)).toBe("−3.3");
    expect(fmtSigned(2, 0)).toBe("+2");
    expect(fmt(-3.25, 1)).not.toContain("-");
  });

  // The bug: "−0.0 ± 0.0" — the sign came from the unrounded value, contradicting the digits.
  it("never signs a value that rounds to zero", () => {
    for (const decimals of [0, 1, 2]) {
      const tiny = 0.49 * 10 ** -decimals;
      for (const n of [tiny, -tiny, 0, -0, tiny / 7, -tiny / 7]) {
        expect(fmtSigned(n, decimals)).not.toMatch(/^[+−-]/);
        expect(fmt(n, decimals)).not.toMatch(/^[+−-]/);
      }
    }
    expect(fmtSigned(-0.04, 1)).toBe("0.0");
    expect(fmtSigned(0.06, 1)).toBe("+0.1");
  });

  it("prints every KPI number with its unit, and a percentage difference in pp", () => {
    expect(quantity(6.25, "/h", 1)).toBe("6.3\u2009/h");
    expect(quantity(17, "min", 1)).toBe("17.0\u2009min");
    expect(quantity(3, "entities", 1)).toBe("3.0\u2009entities");
    expect(quantity(88.2, "%", 1)).toBe("88.2%");
    expect(deltaUnit("%")).toBe("pp");
    expect(signedQuantity(-3.4, deltaUnit("%"), 1)).toBe("−3.4\u2009pp");
    expect(signedQuantity(-0.01, "min", 1)).toBe("0.0\u2009min");
  });
});

describe("verdict", () => {
  const kpi = (objective: "maximize" | "minimize" | null) =>
    ({
      key: "wip",
      label: "WIP",
      unit: "entities",
      domain: "nonNegative",
      decimals: 1,
      definition: "",
      objective,
    }) as KpiDefinition;
  const base = [10, 11, 12, 13, 14];
  const up = base.map((v, i) => v + 2 + (i % 2 ? 0.1 : -0.1));
  const down = base.map((v, i) => v - 2 + (i % 2 ? 0.1 : -0.1));
  const noise = base.map((v, i) => v + (i % 2 ? 1 : -1));
  const verdicts = (objective: "maximize" | "minimize") =>
    judgeKpi(kpi(objective), base, [up, down, noise]).map((c) =>
      c.kind === "verdict" ? c.verdict : null,
    );

  it("decides only when Holm rejects, in the objective's direction", () => {
    expect(verdicts("maximize")).toEqual(["better", "worse", "unclear"]);
    expect(verdicts("minimize")).toEqual(["worse", "better", "unclear"]);
    const [single] = judgeKpi(kpi("maximize"), [5], [[9]]);
    expect(single).toMatchObject({ kind: "verdict", verdict: "unclear" });
    expect(single?.difference.judged).toBeNull();
  });

  it("judges a KPI with no objective by its usual goal: less WIP is better", () => {
    const [c] = judgeKpi(kpi(null), base, [up]);
    expect(c).toMatchObject({ kind: "verdict", verdict: "worse" });
    expect(c?.difference.judged).toMatchObject({ family: { method: "holm", size: 1 } });
  });

  it("gives no verdict for a KPI with no better side, only the judged difference", () => {
    const [c] = judgeKpi({ ...kpi(null), key: "utilization", unit: "%" }, base, [up]);
    expect(c?.kind).toBe("difference");
    expect(c?.difference.judged).toMatchObject({ family: { method: "holm", size: 1 } });
  });
});

describe("intervals", () => {
  // The bug: a significant +0.004 ± 0.002 /h printed "0.0 ± 0.0 /h, better".
  it("shows enough digits that a non-zero interval never prints as ± 0", () => {
    expect(signedInterval(0.004, 0.002, "/h", 1)).toBe("+0.004 ± 0.002\u2009/h");
    expect(signedInterval(-1.92, 0.04, "entities", 1)).toBe("−1.92 ± 0.04\u2009entities");
    expect(signedInterval(-3.4, 0.6, "pp", 1)).toBe("−3.4 ± 0.6\u2009pp");
    expect(intervalDecimals(0, 1)).toBe(1);
    expect(intervalDecimals(null, 1)).toBe(1);
    expect(intervalDecimals(1e-15, 1)).toBe(1);
  });
});
