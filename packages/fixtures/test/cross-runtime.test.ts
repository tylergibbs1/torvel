import { createHash } from "node:crypto";
import { executeRun, planRun } from "@torvel/model";
import { describe, expect, it } from "vitest";
import { loadSample, type SampleName } from "../src/index.ts";

// Same seed ⇒ same bits, on Node (V8) and Bun (JavaScriptCore) alike. CI runs
// the suite under both runtimes, so a golden that only one of them produces
// fails there. Update a golden only for an intended engine change. Last update:
// results gained `dropped` (0 here); every simulated value is unchanged.
const GOLDEN: Record<SampleName, string> = {
  "production-line": "065962739b8b20f8fb233a7389770c7574f3ef4d2f6a2a988f37e1b9109de911",
  warehouse: "b93ee98136d3632417dcab1ffa9776b1835d2e3d297cc42c4f27deea3e035704",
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
