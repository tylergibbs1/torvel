import { readFileSync } from "node:fs";
import { canonicalJson, type ScenarioRef } from "@unbuilt/contracts";
import { executeRun, planRun, validateProject } from "@unbuilt/model";
import { describe, expect, it } from "vitest";
import { loadSample, SAMPLE_NAMES } from "../src/index.ts";

describe.each(SAMPLE_NAMES)("sample %s", (name) => {
  const { project, layout } = loadSample(name);

  it("validates cleanly with its layout", () => {
    expect(validateProject(project, { layout }).issues).toEqual([]);
  });

  it("places every object on the floor", () => {
    for (const o of project.model.objects) expect(layout.objects[o.id], o.id).toBeDefined();
  });

  it("starts every shift calendar on shift, so a fresh run shows work at once", () => {
    const seconds = (d: { value: number; unit: string }) =>
      d.value *
      (({ ms: 0.001, s: 1, min: 60, h: 3600 } as Record<string, number>)[d.unit] ?? Number.NaN);
    for (const s of project.model.schedules) {
      expect(
        s.shifts.some((shift) => seconds(shift.start) === 0),
        `${s.id} has a shift starting at t = 0`,
      ).toBe(true);
    }
  });

  it("is stored in canonical form", () => {
    for (const file of ["project.json", "layout.json"]) {
      const text = readFileSync(new URL(`../samples/${name}/${file}`, import.meta.url), "utf8");
      expect(text).toBe(`${canonicalJson(JSON.parse(text), 2)}\n`);
    }
  });

  it.each<ScenarioRef>(["baseline", ...project.scenarios.map((s) => s.id)])(
    "runs scenario %s",
    (scenario) => {
      const planned = planRun(project, {
        scenario,
        settings: { ...project.runSettings, replications: 2 },
      });
      if (!planned.ok) throw new Error(JSON.stringify(planned.issues));
      const out = executeRun(planned.plan);
      expect(out.manifest.status).toBe("completed");
      for (const o of out.outcomes) {
        if (o.status !== "completed") throw new Error(o.status);
        expect(o.result.conservation.balanced).toBe(true);
        expect(o.result.system.completions).toBeGreaterThan(100);
      }
    },
  );
});

describe("production-line sample", () => {
  it("shows the third assembly station relieving the assembly buffer", () => {
    const { project } = loadSample("production-line");
    const meanBuffer = (scenario: ScenarioRef) => {
      const planned = planRun(project, {
        scenario,
        settings: { ...project.runSettings, replications: 3 },
      });
      if (!planned.ok) throw new Error("plan failed");
      const values = executeRun(planned.plan).outcomes.map((o) =>
        o.status === "completed"
          ? (o.result.objects["q_buffer" as never]?.occupancy.mean ?? 0)
          : Number.NaN,
      );
      return values.reduce((s, v) => s + v, 0) / values.length;
    };
    expect(meanBuffer("assembly_three_stations" as ScenarioRef)).toBeLessThan(
      meanBuffer("baseline"),
    );
  });
});
