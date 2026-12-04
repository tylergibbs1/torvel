import { createHash } from "node:crypto";
import { executeRun, planRun } from "@torvel/model";
import { describe, expect, it } from "vitest";
import { loadSample, type SampleName } from "../src/index.ts";

// Same seed ⇒ same bits, on Node (V8) and Bun (JavaScriptCore) alike. CI runs
// the suite under both runtimes, so a golden that only one of them produces
// fails there. Update a golden only for an intended engine or sample change. Last update: object
// metrics gained `timedOut` (queue timeouts), so every object carries `"timedOut": 0`; with that
// key removed the outcomes hash to the previous goldens (ae90d1e2…, 2067d825…), bit for bit.
const GOLDEN: Record<SampleName, string> = {
  "production-line": "e2081e812c0bcb60f0ec0fe1c1b74000a2752e18c70496dda21b866e099bc2e7",
  warehouse: "b93ee98136d3632417dcab1ffa9776b1835d2e3d297cc42c4f27deea3e035704",
  "shift-change": "c29c874ef89f50954417a1d7b56dc9188beb88ebfd069113bde4b442539df587",
  "site-entrance": "fdec082a0a8643688fc3852534350411643c642936eee74e7e030e794a57f2ed",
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
