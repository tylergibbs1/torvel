// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { settingsOfJob } from "../src/data/server/experiments.ts";
import type { ExperimentDefinition } from "../src/data/types.ts";
import { SettingsSummary, shownSettings } from "../src/workspace/experiments/settings-summary.tsx";

const draft: ExperimentDefinition = {
  id: "exp",
  name: "Compare",
  kind: "compare",
  baseline: "baseline",
  candidates: ["a", "b"],
  replications: 10,
  horizon: { value: 168, unit: "h" },
  warmup: { value: 24, unit: "h" },
  seedPolicy: "common",
  baseSeed: 1,
  objectives: {},
};
// As the agent's job reports it.
const agentRun = settingsOfJob({
  scenarios: ["baseline", "a", "b"],
  experiment: {
    settings: {
      replications: 4,
      horizon: { value: 48, unit: "h" },
      warmup: { value: 2, unit: "h" },
      seeds: [1, 2, 3, 4],
    },
  },
});

afterEach(cleanup);

describe("Experiments run settings header", () => {
  // Regression: an agent ran 4 replications of 48 h, and the header said "10 runs · 168 h", the
  // editor's draft. The header reads the experiment being shown; the draft only while composing.
  it("shows the shown experiment's own settings, not the draft's", () => {
    const shown = shownSettings({ composing: false, running: agentRun, finished: null, draft });
    const { container } = render(<SettingsSummary shown={shown} />);
    const text = container.querySelector(
      "[data-handle='experiments:settings-summary']",
    )?.textContent;
    expect(text).toContain("3 scenarios");
    expect(text).toContain("4 runs");
    expect(text).toContain("48 h");
    expect(text).toContain("Seeds 1 to 4");
    expect(text).not.toContain("168");
  });

  it("falls back to the stored result's settings once the job is gone", () => {
    expect(shownSettings({ composing: false, running: null, finished: agentRun, draft })).toEqual({
      from: "experiment",
      settings: agentRun,
    });
  });

  it("shows the draft only while composing a run, or before any has run", () => {
    expect(
      shownSettings({ composing: true, running: agentRun, finished: agentRun, draft }),
    ).toEqual({ from: "draft", draft });
    expect(shownSettings({ composing: false, running: null, finished: null, draft })).toEqual({
      from: "draft",
      draft,
    });
  });
});
