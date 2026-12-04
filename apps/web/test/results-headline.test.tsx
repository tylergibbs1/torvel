import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { KpiDefinition } from "../src/data/types.ts";
import { ObjectiveVerdictNote } from "../src/workspace/results/ObjectiveVerdictNote.tsx";

const kpi = {
  key: "wip",
  label: "WIP",
  unit: "entities",
  domain: "nonNegative",
  decimals: 1,
  definition: "",
  objective: null,
} as KpiDefinition;

describe("results headline without an objective", () => {
  it("leads with the largest paired difference as the page heading, not a verdict", () => {
    const html = renderToStaticMarkup(
      <ObjectiveVerdictNote
        reading={null}
        largest={{
          kpi,
          scenario: "b",
          difference: {
            n: 10,
            mean: -3,
            half: 0.7,
            judged: {
              family: { method: "holm", alpha: 0.05, size: 2 },
              adjustedP: 0.001,
              level: 0.975,
              significant: true,
            },
          },
        }}
        name={(id) => `Scenario ${id}`}
        evaluated={3}
      />,
    );
    expect(html).toMatch(
      /<h2[^>]*>Scenario b changes WIP by −3\.0 entities vs baseline \(97\.5% CI ± 0\.7 entities\)\.<\/h2>/,
    );
    expect(html).toContain("Holm-adjusted, 2 comparisons");
    expect(html).not.toMatch(/best observed/i);
  });

  it("says no scenario differed when no interval excludes zero", () => {
    const html = renderToStaticMarkup(
      <ObjectiveVerdictNote reading={null} largest={null} name={(id) => id} evaluated={2} />,
    );
    expect(html).toContain("No scenario differed from the baseline on any KPI");
  });
});
