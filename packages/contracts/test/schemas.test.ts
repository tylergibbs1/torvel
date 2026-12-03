import { describe, expect, it } from "vitest";
import {
  Capacity,
  canonicalJson,
  Distribution,
  generateJsonSchemas,
  ModelObject,
  OBJECT_KIND_LABELS,
  OBJECT_KINDS,
  Project,
  RunSettings,
  resolveObjectKind,
  ScenarioId,
  ScenarioRef,
} from "../src/index.ts";

describe("distributions", () => {
  it.each([
    [{ kind: "uniform", min: 5, max: 5, unit: "s" }, "min < max"],
    [{ kind: "triangular", min: 1, mode: 4, max: 3, unit: "s" }, "min <= mode <= max"],
    [{ kind: "exponential", mean: 0, unit: "s" }, "positive"],
    [{ kind: "constant", value: -1, unit: "s" }, "negative"],
    [{ kind: "empirical", values: [1, 2], weights: [1], unit: "s" }, "weights"],
    [{ kind: "constant", value: 1, unit: "m" }, "unit"],
    [{ kind: "normal", mean: 1, sd: 1, unit: "s" }, "unsupported kind"],
  ])("rejects %j (%s)", (input, _why) => {
    expect(Distribution.safeParse(input).success).toBe(false);
  });

  it("accepts each supported kind", () => {
    for (const d of [
      { kind: "constant", value: 0, unit: "ms" },
      { kind: "uniform", min: 1, max: 2, unit: "min" },
      { kind: "triangular", min: 1, mode: 1, max: 2, unit: "h" },
      { kind: "exponential", mean: 3, unit: "s" },
      { kind: "empirical", values: [1, 2, 3], weights: [1, 2, 1], unit: "s" },
    ]) {
      expect(Distribution.parse(d)).toEqual(d);
    }
  });
});

describe("capacity", () => {
  it("is finite (>= 1) unless explicitly unbounded", () => {
    expect(Capacity.safeParse({ kind: "finite", value: 0 }).success).toBe(false);
    expect(Capacity.safeParse({ kind: "finite", value: 1.5 }).success).toBe(false);
    expect(Capacity.safeParse({ kind: "unbounded" }).success).toBe(true);
    expect(Capacity.safeParse(Number.POSITIVE_INFINITY).success).toBe(false);
  });
});

describe("objects", () => {
  it("rejects unknown fields and fields from another kind", () => {
    const sink = { kind: "sink", id: "exit", name: "Exit" };
    expect(ModelObject.safeParse(sink).success).toBe(true);
    expect(
      ModelObject.safeParse({ ...sink, processTime: { kind: "constant", value: 1, unit: "s" } })
        .success,
    ).toBe(false);
  });

  it("rejects ids that are not slugs", () => {
    expect(ModelObject.safeParse({ kind: "sink", id: "Exit 1", name: "Exit" }).success).toBe(false);
  });

  it("applies documented defaults", () => {
    const p = ModelObject.parse({
      kind: "processor",
      id: "p",
      name: "P",
      processTime: { kind: "constant", value: 1, unit: "s" },
    });
    expect(p).toMatchObject({ capacity: 1, resources: [] });
  });
});

describe("scenarios and run settings", () => {
  it("reserves baseline", () => {
    expect(ScenarioId.safeParse("baseline").success).toBe(false);
    expect(ScenarioRef.parse("baseline")).toBe("baseline");
  });

  it("requires one explicit seed per replication", () => {
    const base = { horizon: { value: 1, unit: "h" } };
    expect(
      RunSettings.safeParse({
        ...base,
        replications: 2,
        seedPolicy: { kind: "explicit", seeds: [1] },
      }).success,
    ).toBe(false);
    expect(
      RunSettings.safeParse({
        ...base,
        replications: 2,
        seedPolicy: { kind: "explicit", seeds: [1, 2] },
      }).success,
    ).toBe(true);
    expect(RunSettings.safeParse({ horizon: { value: 0, unit: "h" } }).success).toBe(false);
  });
});

describe("canonicalJson", () => {
  it("is independent of key order and rejects non-finite numbers", () => {
    expect(canonicalJson({ b: 1, a: { d: [1, { z: 1, y: 2 }], c: undefined } })).toBe(
      '{"a":{"d":[1,{"y":2,"z":1}]},"b":1}',
    );
    expect(() => canonicalJson({ a: Number.NaN })).toThrow(/non-finite/);
  });
});

describe("JSON Schema export", () => {
  it("emits a schema per published document", () => {
    const schemas = generateJsonSchemas();
    expect(Object.keys(schemas)).toContain("project");
    const project = JSON.stringify(schemas.project);
    for (const kind of OBJECT_KINDS) expect(project).toContain(`"${kind}"`);
    expect(Project.safeParse({}).success).toBe(false);
  });
});

describe("AnyLogic-familiar labels", () => {
  it("covers every kind and resolves labels and aliases", () => {
    expect(Object.keys(OBJECT_KIND_LABELS).sort()).toEqual([...OBJECT_KINDS].sort());
    expect(resolveObjectKind("Service")).toBe("processor");
    expect(resolveObjectKind("selectoutput")).toBe("router");
    expect(resolveObjectKind("MoveTo")).toBe("transportLink");
    expect(resolveObjectKind("unbatch")).toBe("split");
    expect(resolveObjectKind("conveyor belt")).toBeNull();
  });
});
