import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  Capacity,
  canonicalJson,
  Distribution,
  generateJsonSchemas,
  ModelObject,
  OBJECT_KIND_LABELS,
  OBJECT_KINDS,
  type ObjectKindLabel,
  ObjectMetrics,
  Project,
  RunSettings,
  resolveObjectKind,
  ScenarioId,
  ScenarioRef,
  unjustifiedLabels,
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

  it.each([
    [{ kind: "lognormal", mean: 1, sd: 0, unit: "s" }, "sd", "Too small"],
    [{ kind: "lognormal", mean: 0, sd: 1, unit: "s" }, "mean", "Too small"],
    [{ kind: "lognormal", mean: 1, unit: "s" }, "sd", "either mean and sd, or mu and sigma"],
    [{ kind: "lognormal", mu: 0, sigma: 0, unit: "s" }, "sigma", "Too small"],
    [{ kind: "lognormal", mean: 1, sd: 1, mu: 0, sigma: 1, unit: "s" }, "mu", "either"],
    [{ kind: "lognormal", mu: 800, sigma: 1, unit: "s" }, "mu", "too large"],
    [{ kind: "erlang", k: 0, mean: 1, unit: "s" }, "k", "Too small"],
    [{ kind: "erlang", k: 2.5, mean: 1, unit: "s" }, "k", "expected int"],
    [{ kind: "erlang", k: 1001, mean: 1, unit: "s" }, "k", "Too big"],
    [{ kind: "erlang", k: 2, mean: 0, unit: "s" }, "mean", "Too small"],
  ])("rejects %j at %s", (input, path, message) => {
    const r = Distribution.safeParse(input);
    expect(r.success).toBe(false);
    const issue = r.error?.issues[0];
    expect(issue?.path).toEqual([path]);
    expect(issue?.message).toContain(message);
  });

  it("normalises a log-space lognormal to its mean and sd", () => {
    const mu = 1;
    const sigma = 0.5;
    const d = Distribution.parse({ kind: "lognormal", mu, sigma, unit: "min" });
    const mean = Math.exp(mu + (sigma * sigma) / 2);
    expect(Object.keys(d).sort()).toEqual(["kind", "mean", "sd", "unit"]);
    if (d.kind !== "lognormal") throw new Error("expected lognormal");
    expect(d.mean).toBeCloseTo(mean, 12);
    expect(d.sd).toBeCloseTo(mean * Math.sqrt(Math.exp(sigma * sigma) - 1), 12);
    expect(canonicalJson(d)).not.toContain("mu");
    expect(Distribution.parse(d)).toEqual(d);
  });

  it("publishes both lognormal input forms and only mean/sd as output", () => {
    const text = JSON.stringify(generateJsonSchemas().project);
    expect(text).toContain('"lognormal"');
    expect(text).toContain('"sigma"');
    expect(text).toContain('"erlang"');
    const output = JSON.stringify(z.toJSONSchema(Distribution, { io: "output" }));
    expect(output).toContain('"lognormal"');
    expect(output).not.toContain('"sigma"');
  });

  it("accepts each supported kind", () => {
    for (const d of [
      { kind: "constant", value: 0, unit: "ms" },
      { kind: "uniform", min: 1, max: 2, unit: "min" },
      { kind: "triangular", min: 1, mode: 1, max: 2, unit: "h" },
      { kind: "exponential", mean: 3, unit: "s" },
      { kind: "lognormal", mean: 3, sd: 1.5, unit: "s" },
      { kind: "erlang", k: 1, mean: 3, unit: "s" },
      { kind: "erlang", k: 1000, mean: 3, unit: "h" },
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

describe("object kind labels", () => {
  it("covers every kind and resolves labels and aliases", () => {
    expect(Object.keys(OBJECT_KIND_LABELS).sort()).toEqual([...OBJECT_KINDS].sort());
    expect(resolveObjectKind("Service")).toBe("processor");
    expect(resolveObjectKind("selectoutput")).toBe("router");
    expect(resolveObjectKind("MoveTo")).toBe("transportLink");
    expect(resolveObjectKind("Select Output")).toBe("router");
    expect(resolveObjectKind("Move To")).toBe("transportLink");
    expect(resolveObjectKind("unbatch")).toBe("unbatch");
    expect(resolveObjectKind("Hold")).toBe("gate");
    expect(resolveObjectKind("combine")).toBe("assemble");
    expect(resolveObjectKind("conveyor belt")).toBe("conveyor");
    expect(resolveObjectKind("turntable")).toBe("transfer");
  });

  // docs/CLEAN-ROOM.md "Vocabulary": every label names a precedent or a maintainer decision.
  it("justifies every label, and flags one that is not", () => {
    expect(unjustifiedLabels(OBJECT_KIND_LABELS)).toEqual([]);
    expect(
      unjustifiedLabels({
        probe: { label: "Probe" },
        empty: { label: "Empty", basis: { kind: "maintainer", reason: " " } },
        cited: { label: "Cited", basis: { kind: "precedent", source: "GPSS" } },
      }),
    ).toEqual(["Probe", "Empty"]);
    // @ts-expect-error a label without a basis does not type-check
    const unlisted: ObjectKindLabel = { label: "Probe", aliases: [] };
    expect(unjustifiedLabels({ unlisted })).toEqual(["Probe"]);
  });
});

describe("station states added later", () => {
  it("read as 0 s in a result stored before they existed", () => {
    const stat = { mean: 0, max: 0, final: 0 };
    const stored = {
      kind: "processor",
      entered: 1,
      exited: 1,
      occupancy: stat,
      timeInObject: null,
      states: { busy: 3, blocked: 0, starved: 7, waitingResource: 0, down: 0, offShift: 0 },
      utilization: null,
    };
    expect(ObjectMetrics.parse(stored).states).toMatchObject({ busy: 3, setup: 0 });
  });
});
