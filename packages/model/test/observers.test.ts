import { Model, type ModelObject, Project, type ProjectInput } from "@torvel/contracts";
import { describe, expect, it } from "vitest";
import { compile, functionNames, hashModel, modelScope, validateModel } from "../src/index.ts";

type ModelInput = NonNullable<ProjectInput["model"]>;

const c = (value: number) => ({ kind: "constant", value, unit: "s" }) as const;

const BASE: ModelInput = {
  entityTypes: [{ id: "part", name: "Part", attributes: { size: { type: "number", default: 1 } } }],
  objects: [
    { kind: "source", id: "src", name: "Src", entityType: "part", interarrival: c(5) },
    { kind: "queue", id: "q", name: "Queue", capacity: { kind: "unbounded" } },
    { kind: "processor", id: "proc", name: "Proc", processTime: c(3) },
    { kind: "resourcePool", id: "crew", name: "Crew", capacity: 2 },
    { kind: "sink", id: "exit", name: "Exit" },
  ],
  connections: [
    { id: "c1", from: "src", to: "q" },
    { id: "c2", from: "q", to: "proc" },
    { id: "c3", from: "proc", to: "exit" },
  ],
};

const issuesOf = (extra: Partial<ModelInput>) =>
  validateModel(Model.parse({ ...BASE, ...extra })).filter((i) => i.severity === "error");

const dataset = (expr: string) => ({ datasets: [{ id: "d", name: "D", expr }] });

describe("observer expressions", () => {
  it("read the running model in datasets and statistics", () => {
    expect(issuesOf(dataset('contents("q") + wip() - completed() + arrivals()'))).toEqual([]);
    expect(issuesOf(dataset('state("proc") = "busy"'))).toEqual([]);
    expect(issuesOf(dataset('contents("crew")'))).toEqual([]);
    expect(
      issuesOf({
        statistics: [
          { kind: "tally", id: "t", name: "T", at: "exit", value: "size * 2", when: "size > 0" },
          { kind: "level", id: "l", name: "L", value: 'entered("q") - exited("q")' },
        ],
      }),
    ).toEqual([]);
  });

  it("refuse state functions anywhere else", () => {
    const router: ModelObject = Model.parse({
      ...BASE,
      objects: [
        {
          kind: "router",
          id: "r",
          name: "R",
          rule: {
            kind: "condition",
            cases: [{ when: 'contents("q") > 3', to: "exit" }],
            default: "exit",
          },
        },
      ],
    }).objects[0] as ModelObject;
    const issues = validateModel(
      Model.parse({ ...BASE, objects: [...(BASE.objects ?? []), router] }),
    );
    expect(issues.find((i) => i.code === "invalid_expression")?.message).toContain(
      "contents() reads the running model; only datasets and statistics can",
    );
  });

  it("refuse random draws, attributes outside a tally, unknown objects and text values", () => {
    expect(issuesOf(dataset("uniform(1, 2)"))[0]?.message).toContain("cannot");
    expect(issuesOf(dataset("size"))[0]?.message).toContain("has no entity");
    expect(issuesOf(dataset('contents("qq")'))[0]?.message).toContain(
      'No object "qq": did you mean q?',
    );
    expect(issuesOf(dataset('entered("crew")'))[0]?.message).toContain("is a resource pool");
    expect(issuesOf(dataset('state("proc")'))[0]?.message).toContain("not text");
  });

  it("refuse tallies where nothing enters, and duplicate ids", () => {
    const at = (where: string) =>
      issuesOf({ statistics: [{ kind: "tally", id: "t", name: "T", at: where, value: "1" }] });
    expect(at("src")[0]?.code).toBe("unknown_reference");
    expect(at("crew")[0]?.code).toBe("unknown_reference");
    expect(at("nope")[0]?.code).toBe("unknown_reference");
    expect(
      issuesOf({
        datasets: [
          { id: "d", name: "A", expr: "wip()" },
          { id: "d", name: "B", expr: "wip()" },
        ],
      })[0]?.code,
    ).toBe("duplicate_id");
  });
});

describe("old models", () => {
  it("keep their hash: observers are absent, not empty", () => {
    const model = Model.parse(BASE);
    expect(model.datasets).toBeUndefined();
    expect(model.statistics).toBeUndefined();
    expect(hashModel(model)).toBe(hashModel(Model.parse(JSON.parse(JSON.stringify(BASE)))));
    const compiled = compile(
      Project.parse({
        schemaVersion: 1,
        name: "t",
        model: BASE,
        runSettings: { horizon: { value: 1, unit: "h" } },
      }),
    );
    expect(compiled.ok && compiled.engineModel.observers).toBe(undefined);
  });
});

describe("functions a field may call", () => {
  it("offers state functions only where the scope reads the running model", () => {
    const scope = modelScope(Model.parse({}));
    expect(functionNames(scope)).not.toContain("wip");
    expect(functionNames(scope)).toContain("sqrt");
    expect(functionNames({ ...scope, state: new Map() })).toContain("wip");
  });
});
