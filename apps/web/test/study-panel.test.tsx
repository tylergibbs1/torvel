// @vitest-environment jsdom

import { render, screen, within } from "@testing-library/react";
import type { StudyRecord } from "@torvel/contracts";
import { describe, expect, it } from "vitest";
import { StudyPanel } from "../src/workspace/results/StudyPanel.tsx";

function record(analysis: StudyRecord["analysis"], statement: string): StudyRecord {
  return {
    definition: {
      name: "s",
      scenario: "baseline",
      factors: [],
      method: {
        kind: "precision",
        target: { kind: "relative", value: 0.05 },
        candidates: [],
        initialReplications: 10,
        maxReplications: 200,
      },
      horizon: { value: 8, unit: "h" },
      warmup: { value: 0, unit: "s" },
      replications: 5,
      baseSeed: 1,
      designSeed: 1,
      metrics: [],
    },
    analysis,
    statement,
    budget: { points: 4, runs: 40 },
    references: ["Kim & Nelson (2001)"],
  } as StudyRecord;
}

describe("study panel", () => {
  it("states the finding, the budget and the sources", () => {
    render(
      <StudyPanel
        study={record(
          {
            kind: "precision",
            target: { kind: "relative", value: 0.05 },
            replications: 12,
            met: true,
            checks: [
              {
                arm: "baseline",
                metric: "system.throughputPerHour",
                halfWidth: 0.2,
                required: 0.4,
                met: true,
              },
            ],
          },
          "12 replications met the target.",
        )}
      />,
    );
    expect(
      screen.getByRole("heading", { name: "Replications for a precision target" }),
    ).toBeTruthy();
    expect(screen.getByText("12 replications met the target.")).toBeTruthy();
    expect(screen.getByText("4 points plus the baseline, 40 replication runs")).toBeTruthy();
    expect(screen.getByText("Kim & Nelson (2001)")).toBeTruthy();
  });

  it("marks a calibrated factor the data cannot pin down as not identified", () => {
    render(
      <StudyPanel
        study={record(
          {
            kind: "calibrate",
            points: [],
            distance: "rms",
            generations: [],
            posterior: [
              {
                factor: "arrivals",
                mean: 20,
                sd: 1,
                q025: 18,
                q500: 20,
                q975: 22,
                priorSd: 6,
                identified: true,
              },
              {
                factor: "service",
                mean: 60,
                sd: 9,
                q025: 45,
                q500: 60,
                q975: 75,
                priorSd: 10,
                identified: false,
              },
            ],
            best: null,
          },
          "Calibrated.",
        )}
      />,
    );
    const service = screen.getByText("service").closest("tr");
    expect(service && within(service).getByText("No")).toBeTruthy();
    const arrivals = screen.getByText("arrivals").closest("tr");
    expect(arrivals && within(arrivals).getByText("20.0 (18.0 to 22.0)")).toBeTruthy();
  });
});
