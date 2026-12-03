import { executeRun, planRun } from "@unbuilt/model";
import { describe, expect, it } from "vitest";
import { loadSample } from "../src/index.ts";

describe("determinism", () => {
  it("same model, seed and settings give identical events and metrics", () => {
    const { project } = loadSample("production-line");
    const settings = { ...project.runSettings, replications: 2 };
    const plan = (p: typeof project) => {
      const r = planRun(p, { settings });
      if (!r.ok) throw new Error("plan failed");
      return r.plan;
    };
    const a = executeRun(plan(project));
    const b = executeRun(plan(structuredClone(project)));
    expect(a.manifest).toEqual(b.manifest);
    expect(b.outcomes).toEqual(a.outcomes);
    const counts = a.outcomes.map((o) => (o.status === "completed" ? o.result.eventCount : -1));
    expect(counts.every((n) => n > 1000)).toBe(true);

    const reseeded = planRun(project, {
      settings: { ...settings, seedPolicy: { kind: "sequential", baseSeed: 99 } },
    });
    if (!reseeded.ok) throw new Error("plan failed");
    expect(executeRun(reseeded.plan).outcomes).not.toEqual(a.outcomes);
  });
});
