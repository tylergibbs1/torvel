import { ScenarioRef } from "@unbuilt/contracts";
import { describe, expect, it } from "vitest";
import { verdictSentence } from "../src/report.ts";

describe("experiment report verdict", () => {
  it("names a winner only for a best verdict", () => {
    const d = {
      kind: "interval",
      n: 10,
      mean: 2,
      stdDev: 1,
      ci: { level: 0.95, lower: 1, upper: 3, halfWidth: 1 },
    } as const;
    expect(
      verdictSentence("tp", { kind: "best", best: { arm: ScenarioRef.parse("a"), difference: d } }),
    ).toMatch(/^Best observed on tp: a.*Not a proven optimum/);
    for (const reason of ["unchanged", "within-noise", "worse", "too-few-replications"] as const)
      expect(
        verdictSentence("tp", {
          kind: "no-difference",
          reason,
          compared: [ScenarioRef.parse("a")],
        }),
      ).not.toMatch(/best/i);
    expect(
      verdictSentence("tp", {
        kind: "tie",
        tied: [
          { arm: ScenarioRef.parse("a"), difference: d },
          { arm: ScenarioRef.parse("b"), difference: d },
        ],
      }),
    ).toMatch(/^Tie on tp: a, b/);
  });
});
