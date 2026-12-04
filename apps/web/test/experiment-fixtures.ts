import { settingsOfJob } from "../src/data/server/experiments.ts";

/** What a test experiment ran with: two scenarios, ten replications, as its job would say. */
export const RAN_WITH = settingsOfJob({
  scenarios: ["baseline", "b"],
  experiment: {
    settings: {
      replications: 10,
      horizon: { value: 24, unit: "h" },
      warmup: { value: 0, unit: "h" },
      seeds: Array.from({ length: 10 }, (_, i) => i + 1),
    },
  },
});
