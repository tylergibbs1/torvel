import { ScenarioRef } from "@torvel/contracts";
import { describe, expect, it } from "vitest";
import { verdictSentence } from "../src/report.ts";

describe("experiment report verdict", () => {
  const family = { method: "holm", alpha: 0.05, size: 3 } as const;
  const test = {
    family,
    n: 10,
    mean: 2,
    p: 0.004,
    adjustedP: 0.012,
    interval: { level: 1 - 0.05 / 3, lower: 0.9, upper: 3.1, halfWidth: 1.1 },
    significant: true,
  } as const;

  it("names a winner only for a best verdict, with the family it was judged in", () => {
    expect(
      verdictSentence("tp", { kind: "best", family, best: { arm: ScenarioRef.parse("a"), test } }),
    ).toMatch(
      /^Best observed on tp: a, 2 ± 1\.1000 \(98\.33% CI, adjusted p = 0\.012000; Holm-adjusted, 3 comparisons\).*Not a proven optimum/,
    );
    for (const reason of ["unchanged", "within-noise", "worse", "too-few-replications"] as const)
      expect(
        verdictSentence("tp", {
          kind: "no-difference",
          reason,
          compared: [ScenarioRef.parse("a")],
          family,
        }),
      ).not.toMatch(/best/i);
    expect(
      verdictSentence("tp", {
        kind: "no-difference",
        reason: "within-noise",
        compared: [ScenarioRef.parse("a")],
        family,
      }),
    ).toMatch(/Holm-adjusted, 3 comparisons/);
    expect(
      verdictSentence("tp", {
        kind: "tie",
        family,
        tied: [
          { arm: ScenarioRef.parse("a"), test },
          { arm: ScenarioRef.parse("b"), test },
        ],
      }),
    ).toMatch(/^Tie on tp: a, b each improved on the baseline \(Holm-adjusted, 3 comparisons\)/);
  });
});
