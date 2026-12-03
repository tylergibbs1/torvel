import { Project, type ProjectInput } from "@unbuilt/contracts";
import { ENGINE_VERSION } from "@unbuilt/engine";
import { describe, expect, it } from "vitest";
import {
  applyScenario,
  durationTicks,
  executeRun,
  hashModel,
  planRun,
  resolveRunSettings,
  sha256Hex,
  validateProject,
} from "../src/index.ts";

const input: ProjectInput = {
  schemaVersion: 1,
  name: "t",
  model: {
    entityTypes: [{ id: "part", name: "Part" }],
    objects: [
      {
        kind: "source",
        id: "src",
        name: "Src",
        entityType: "part",
        interarrival: { kind: "exponential", mean: 5, unit: "s" },
      },
      {
        kind: "processor",
        id: "proc",
        name: "Proc",
        processTime: { kind: "exponential", mean: 4, unit: "s" },
      },
      { kind: "sink", id: "exit", name: "Exit" },
    ],
    connections: [
      { id: "c1", from: "src", to: "proc" },
      { id: "c2", from: "proc", to: "exit" },
    ],
  },
  scenarios: [
    {
      id: "two_slots",
      name: "Two slots",
      patches: [{ objectId: "proc", path: ["capacity"], value: 2 }],
    },
    {
      id: "bad_unit",
      name: "Bad unit",
      patches: [{ objectId: "proc", path: ["processTime", "unit"], value: "m" }],
    },
    { id: "ghost", name: "Ghost", patches: [{ objectId: "nope", path: ["capacity"], value: 2 }] },
  ],
  runSettings: {
    horizon: { value: 1, unit: "h" },
    replications: 3,
    seedPolicy: { kind: "sequential", baseSeed: 0xffff_fffe },
  },
};

describe("scenarios", () => {
  it("patch a copy and never mutate the baseline", () => {
    const project = Project.parse(input);
    const before = JSON.stringify(project);
    const r = applyScenario(project, "two_slots" as never);
    expect(r.ok && r.model.objects[1]).toMatchObject({ capacity: 2 });
    expect(JSON.stringify(project)).toBe(before);
  });

  it("report unit mismatches and unknown objects from patches", () => {
    const report = validateProject(Project.parse(input));
    expect(report.ok).toBe(false);
    expect(report.issues.map((i) => i.code).sort()).toEqual(["unit_mismatch", "unknown_reference"]);
    expect(report.issues.every((i) => i.message.startsWith("Scenario"))).toBe(true);
  });
});

function reverseKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(reverseKeys);
  if (v === null || typeof v !== "object") return v;
  return Object.fromEntries(
    Object.entries(v)
      .reverse()
      .map(([k, x]) => [k, reverseKeys(x)]),
  );
}

describe("hashing", () => {
  it("implements SHA-256", () => {
    expect(sha256Hex("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(sha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    expect(sha256Hex("a".repeat(1000))).toBe(
      "41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3",
    );
    expect(sha256Hex("é✓")).toBe(sha256Hex("é✓"));
  });

  it("is stable under key order and changes with semantics", () => {
    const a = Project.parse(input).model;
    const reordered = Project.parse(reverseKeys(input)).model;
    expect(hashModel(a)).toBe(hashModel(reordered));
    const patched = applyScenario(Project.parse(input), "two_slots" as never);
    expect(patched.ok && hashModel(patched.model)).not.toBe(hashModel(a));
  });
});

describe("run settings", () => {
  it("rounds half to even and expands sequential seeds modulo 2^32", () => {
    expect(durationTicks({ value: 2.5, unit: "ms" })).toBe(2);
    expect(durationTicks({ value: 3.5, unit: "ms" })).toBe(4);
    const r = resolveRunSettings(Project.parse(input).runSettings);
    expect(r.ok && r.settings.seeds).toEqual([0xffff_fffe, 0xffff_ffff, 0]);
  });
});

describe("planRun / executeRun", () => {
  it("records provenance in the manifest and reproduces results", () => {
    const project = Project.parse({ ...input, scenarios: [input.scenarios?.[0]] });
    const planned = planRun(project, { scenario: "two_slots" as never });
    if (!planned.ok) throw new Error(JSON.stringify(planned.issues));
    const first = executeRun(planned.plan);
    const second = executeRun(planned.plan);
    expect(first.manifest).toMatchObject({
      status: "completed",
      engineVersion: ENGINE_VERSION,
      rngAlgorithm: "pcg32-v1",
      scenario: "two_slots",
      seeds: [0xffff_fffe, 0xffff_ffff, 0],
    });
    expect(first.manifest.metricDefinitions.length).toBeGreaterThan(5);
    expect(first.outcomes).toHaveLength(3);
    expect(second.outcomes).toEqual(first.outcomes);
  });

  it("stops at cancellation", () => {
    const planned = planRun(Project.parse({ ...input, scenarios: [] }));
    if (!planned.ok) throw new Error("plan failed");
    const out = executeRun(planned.plan, { isCancelled: () => true });
    expect(out.manifest.status).toBe("cancelled");
  });
});
