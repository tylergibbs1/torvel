import { createHash } from "node:crypto";
import { executeRun, planRun } from "@torvel/model";
import { describe, expect, it } from "vitest";
import { loadSample, type SampleName } from "../src/index.ts";

// Same seed ⇒ same bits, on Node (V8) and Bun (JavaScriptCore) alike. CI runs
// the suite under both runtimes, so a golden that only one of them produces
// fails there. Update a golden only for an intended engine or sample change. Last update:
// station states gained `setup` (every processor's `states` carries `"setup": 0`) and object
// metrics gained `timedOut` (every object carries `"timedOut": 0`); with those two keys removed
// all four samples hash to the previous goldens (e2081e81…, b93ee981…, c29c874e…, fdec082a…),
// bit for bit.
const GOLDEN: Record<SampleName, string> = {
  "production-line": "ddf66cbcf1f340477d293dfb1ea0cf495ef666d9b85973cdb5a8e0ca3c4511ba",
  warehouse: "23c0ccc110e7e0d515db1d1fe59ebb15d20ce14686f40af5da732933b953350f",
  "shift-change": "4b2c76b9bc88e9702d90c495530e3091c5bb90a7eff158dd8defc1f6201bf6b6",
  "site-entrance": "9d82bad4b7fcc256ef71da6a17d4530a019ded66459aee309ac1bc2fb87c6119",
  "demand-line": "92c4c4c90439a53a2013bc61b2cc6afe562a72a6e9560d1b06f101d5ba4116b1",
};

describe.each(Object.keys(GOLDEN) as SampleName[])("sample %s", (name) => {
  it("reproduces the golden replications for seed 42", () => {
    const { project } = loadSample(name);
    const planned = planRun(project, {
      scenario: "baseline",
      settings: {
        ...project.runSettings,
        replications: 5,
        seedPolicy: { kind: "sequential", baseSeed: 42 },
      },
    });
    if (!planned.ok) throw new Error(JSON.stringify(planned.issues));
    const outcomes = JSON.stringify(executeRun(planned.plan).outcomes);
    expect(createHash("sha256").update(outcomes).digest("hex")).toBe(GOLDEN[name]);
  });
});
