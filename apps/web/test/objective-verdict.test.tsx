import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ExperimentResults, KpiKey } from "../src/data/types.ts";
import { objectiveReading } from "../src/lib/stats.ts";
import { ObjectiveVerdictNote } from "../src/workspace/results/ObjectiveVerdictNote.tsx";

const BASE = [60.1, 59.8, 60.3, 60.0, 59.9, 60.2, 60.0, 59.7, 60.4, 60.1];

/** Results whose throughput replications per scenario are `throughput`; baseline first. */
function results(throughput: Record<string, readonly number[]>): ExperimentResults {
  const values = (tp: readonly number[]): Record<KpiKey, readonly number[]> => ({
    throughput: tp,
    cycleTime: tp,
    wip: tp,
    utilization: tp,
  });
  return {
    experiment: "exp",
    kpis: [
      {
        key: "throughput",
        label: "Throughput",
        unit: "/h",
        decimals: 1,
        definition: "",
        objective: "maximize",
      },
    ],
    scenarios: Object.entries(throughput).map(([scenario, tp]) => ({
      scenario,
      values: values(tp),
      utilizationByBlock: [],
      wipSeries: [],
      cycleTimes: [],
    })),
    replications: BASE.length,
    seeds: BASE.map((_, i) => i + 1),
    provenance: { revision: null, modelHash: "" },
  };
}

function render(r: ExperimentResults): string {
  const reading = objectiveReading(r);
  if (reading === null) throw new Error("expected an objective");
  return renderToStaticMarkup(
    <ObjectiveVerdictNote reading={reading} name={(id) => `Scenario ${id}`} evaluated={3} />,
  );
}

describe("objective verdict note", () => {
  it("names no best when no scenario changed the objective, and says why that can happen", () => {
    const html = render(results({ baseline: BASE, a: BASE, b: BASE }));
    expect(html).not.toMatch(/best observed/i);
    expect(html).toContain("Throughput didn’t change in any scenario");
    expect(html).toMatch(/limited by an input/);
  });

  it("names no best when every paired interval includes zero", () => {
    const noisy = BASE.map((v, i) => v + (i % 2 ? 0.3 : -0.25));
    const html = render(results({ baseline: BASE, a: noisy, b: BASE }));
    expect(html).not.toMatch(/best observed/i);
    expect(html).toContain("No scenario differed from the baseline on Throughput");
  });

  it("names the best observed candidate only when its interval clears zero, not as an optimum", () => {
    const html = render(
      results({ baseline: BASE, a: BASE.map((v) => v + 4), b: BASE.map((v) => v + 1) }),
    );
    expect(html).toContain("Best observed on Throughput: Scenario a, +4.0/h");
    expect(html).toContain("not a proven optimum");
  });

  it("reports indistinguishable improvements as a tie", () => {
    const html = render(
      results({
        baseline: BASE,
        a: BASE.map((v) => v + 4),
        b: BASE.map((v, i) => v + 4 + (i % 2 ? 0.2 : -0.2)),
      }),
    );
    expect(html).not.toMatch(/best observed/i);
    expect(html).toContain("Tie on Throughput: Scenario a and Scenario b");
  });
});
