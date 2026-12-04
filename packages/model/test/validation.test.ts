import {
  type IssueCode,
  Layout,
  Project,
  type ProjectInput,
  type TimeUnit,
} from "@torvel/contracts";
import { describe, expect, it } from "vitest";
import { compile, parseProject, validateProject } from "../src/index.ts";

const c = (value: number, unit: TimeUnit = "s") => ({ kind: "constant", value, unit }) as const;

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

function base(): ProjectInput {
  return {
    schemaVersion: 1,
    name: "t",
    model: {
      entityTypes: [
        { id: "part", name: "Part", attributes: { size: { type: "number", default: 1 } } },
      ],
      objects: [
        { kind: "source", id: "src", name: "Src", entityType: "part", interarrival: c(5) },
        { kind: "processor", id: "proc", name: "Proc", processTime: c(3) },
        { kind: "sink", id: "exit", name: "Exit" },
      ],
      connections: [
        { id: "c1", from: "src", to: "proc" },
        { id: "c2", from: "proc", to: "exit" },
      ],
    },
    runSettings: { horizon: { value: 1, unit: "h" } },
  };
}

type Mutator = (p: ProjectInput & { model: NonNullable<ProjectInput["model"]> }) => void;

function issuesAfter(mutate: Mutator, layout?: Layout) {
  const input = clone(base()) as Parameters<Mutator>[0];
  mutate(input);
  return validateProject(Project.parse(input), layout ? { layout } : {}).issues;
}

const codes = (issues: readonly { code: IssueCode; severity: string }[]) =>
  issues.map((i) => `${i.severity}:${i.code}`);

describe("validateProject", () => {
  it("accepts a valid model without issues", () => {
    expect(issuesAfter(() => {})).toEqual([]);
  });

  it.each<[string, Mutator, string]>([
    ["unconnected output", (p) => void p.model.connections?.pop(), "error:unconnected_output"],
    [
      "multiple outputs without a router",
      (p) => {
        p.model.objects?.push({ kind: "sink", id: "exit2", name: "Exit 2" });
        p.model.connections?.push({ id: "c3", from: "proc", to: "exit2" });
      },
      "error:multiple_outputs",
    ],
    [
      "missing entity type",
      (p) => Object.assign(p.model.objects?.[0] ?? {}, { entityType: "widget" }),
      "error:missing_entity_type",
    ],
    [
      "unreachable object",
      (p) => {
        p.model.objects?.push({
          kind: "queue",
          id: "orphan",
          name: "Orphan",
          capacity: { kind: "unbounded" },
        });
        p.model.connections?.push({ id: "c3", from: "orphan", to: "exit" });
      },
      "warning:unreachable",
    ],
    [
      "unknown connection endpoint",
      (p) => p.model.connections?.push({ id: "c3", from: "proc", to: "nowhere" }),
      "error:unknown_reference",
    ],
    [
      "connection into a source",
      (p) => p.model.connections?.push({ id: "c3", from: "proc", to: "src" }),
      "error:invalid_connection",
    ],
    [
      "duplicate object id",
      (p) => p.model.objects?.push({ kind: "sink", id: "exit", name: "Again" }),
      "error:duplicate_id",
    ],
    [
      "unknown resource pool",
      (p) =>
        Object.assign(p.model.objects?.[1] ?? {}, { resources: [{ pool: "ghost", quantity: 1 }] }),
      "error:unknown_reference",
    ],
    [
      "resource need above pool capacity",
      (p) => {
        p.model.objects?.push({ kind: "resourcePool", id: "ops", name: "Ops", capacity: 1 });
        Object.assign(p.model.objects?.[1] ?? {}, { resources: [{ pool: "ops", quantity: 2 }] });
      },
      "error:unsatisfiable_resource",
    ],
    [
      "unused pool",
      (p) => p.model.objects?.push({ kind: "resourcePool", id: "ops", name: "Ops", capacity: 1 }),
      "warning:unused",
    ],
    [
      "zero interarrival",
      (p) => Object.assign(p.model.objects?.[0] ?? {}, { interarrival: c(0) }),
      "error:zero_duration",
    ],
    [
      "sub-tick interarrival",
      (p) => Object.assign(p.model.objects?.[0] ?? {}, { interarrival: c(0.2, "ms") }),
      "error:zero_duration",
    ],
    [
      "zero processing time",
      (p) => Object.assign(p.model.objects?.[1] ?? {}, { processTime: c(0) }),
      "warning:zero_duration",
    ],
    [
      "unrepresentable duration",
      (p) => Object.assign(p.model.objects?.[1] ?? {}, { processTime: c(1e300, "h") }),
      "error:unrepresentable_duration",
    ],
    [
      "invalid schedule",
      (p) => {
        p.model.schedules = [
          {
            id: "s",
            name: "S",
            cycle: { value: 8, unit: "h" },
            shifts: [{ start: { value: 6, unit: "h" }, end: { value: 9, unit: "h" } }],
          },
        ];
        Object.assign(p.model.objects?.[1] ?? {}, { schedule: "s" });
      },
      "error:invalid_schedule",
    ],
    [
      "attribute of the wrong type",
      (p) =>
        Object.assign(p.model.objects?.[0] ?? {}, {
          assign: [{ attribute: "size", value: { kind: "fixed", value: "big" } }],
        }),
      "error:attribute_mismatch",
    ],
    [
      "processor resource priority by an undefined attribute",
      (p) =>
        Object.assign(p.model.objects?.[1] ?? {}, {
          resourcePriority: { attribute: "urgency" },
        }),
      "error:attribute_mismatch",
    ],
    [
      "priority queue by a string attribute",
      (p) => {
        const types = p.model.entityTypes ?? [];
        Object.assign(types[0]?.attributes ?? {}, { tier: { type: "string", default: "a" } });
        p.model.objects?.splice(1, 0, {
          kind: "queue",
          id: "q",
          name: "Q",
          capacity: { kind: "unbounded" },
          discipline: { kind: "priority", attribute: "tier" },
        });
        Object.assign(p.model.connections?.[0] ?? {}, { to: "q" });
        p.model.connections?.push({ id: "c3", from: "q", to: "proc" });
      },
      "error:attribute_mismatch",
    ],
    [
      "priority attribute missing on one entity type",
      (p) => {
        p.model.entityTypes?.push({ id: "box", name: "Box" });
        Object.assign(p.model.objects?.[1] ?? {}, { resourcePriority: { attribute: "size" } });
      },
      "error:attribute_mismatch",
    ],
    [
      "warm-up not shorter than horizon",
      (p) => Object.assign(p.runSettings, { warmup: { value: 60, unit: "min" } }),
      "error:invalid_run_settings",
    ],
  ])("%s", (_name, mutate, expected) => {
    expect(codes(issuesAfter(mutate))).toContain(expected);
  });

  it("flags a loop of objects that always take zero time", () => {
    const issues = issuesAfter((p) => {
      p.model.objects?.push(
        { kind: "queue", id: "qa", name: "A", capacity: { kind: "unbounded" } },
        { kind: "router", id: "r", name: "R", rule: { kind: "roundRobin", to: ["qa", "exit"] } },
      );
      p.model.connections = [
        { id: "c1", from: "src", to: "proc" },
        { id: "c2", from: "proc", to: "qa" },
        { id: "c3", from: "qa", to: "r" },
        { id: "c4", from: "r", to: "qa" },
        { id: "c5", from: "r", to: "exit" },
      ];
    });
    expect(codes(issues)).toContain("error:zero_duration_cycle");
    expect(issues.find((i) => i.code === "zero_duration_cycle")?.message).toMatch(
      /"qa" -> "r"|"r" -> "qa"/,
    );
  });

  it("allows rework loops that contain a timed object", () => {
    const issues = issuesAfter((p) => {
      p.model.objects?.push({
        kind: "router",
        id: "r",
        name: "R",
        rule: {
          kind: "probability",
          branches: [
            { to: "proc", weight: 1 },
            { to: "exit", weight: 9 },
          ],
        },
      });
      p.model.connections = [
        { id: "c1", from: "src", to: "proc" },
        { id: "c2", from: "proc", to: "r" },
        { id: "c3", from: "r", to: "proc" },
        { id: "c4", from: "r", to: "exit" },
      ];
    });
    expect(issues).toEqual([]);
  });

  it("checks router targets against connections", () => {
    const issues = issuesAfter((p) => {
      p.model.objects?.push({
        kind: "router",
        id: "r",
        name: "R",
        rule: { kind: "roundRobin", to: ["exit", "proc"] },
      });
      p.model.connections = [
        { id: "c1", from: "src", to: "r" },
        { id: "c2", from: "r", to: "exit" },
        { id: "c3", from: "proc", to: "exit" },
      ];
    });
    expect(issues.find((i) => i.code === "invalid_router")).toMatchObject({
      severity: "error",
      objectId: "r",
    });
  });

  it("warns when two pieces of equipment overlap on the floor, by their turned size", () => {
    const at = (x: number, y: number, width: number, depth: number, rotation = 0) => ({
      x,
      y,
      rotation,
      size: { width, depth, height: 1 },
    });
    const overlapping = Layout.parse({
      schemaVersion: 1,
      units: "m",
      // proc spans x 4..6; exit, 4 m long but turned a quarter, spans x 5.5..6.5.
      objects: { src: at(0, 0, 2, 2), proc: at(5, 5, 2, 2), exit: at(6, 5, 4, 1, 90) },
    });
    const issues = issuesAfter(() => {}, overlapping).filter((i) => i.code === "layout_overlap");
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ severity: "warning", objectId: "proc" });
    expect(issues[0]?.message).toContain("exit");
    // Unturned, exit would reach x 4..8 and still overlap; turned the other way round, side by
    // side and only touching, nothing is reported.
    const touching = Layout.parse({
      schemaVersion: 1,
      units: "m",
      objects: { proc: at(5, 5, 2, 2), exit: at(6.5, 5, 4, 1, 90) },
    });
    expect(issuesAfter(() => {}, touching).filter((i) => i.code === "layout_overlap")).toEqual([]);
    // A conveyor runs into the machines it links; that is not a clash.
    const belt = Layout.parse({
      schemaVersion: 1,
      units: "m",
      objects: { proc: at(5, 5, 2, 2), belt: at(8, 5, 6, 1), exit: at(11, 5, 2, 2) },
    });
    const withBelt = issuesAfter((p) => {
      p.model.objects?.push({
        kind: "transportLink",
        id: "belt",
        name: "Belt",
        travel: {
          kind: "distance",
          distance: { value: 6, unit: "m" },
          speed: { value: 1, unit: "m/s" },
        },
        capacity: { kind: "unbounded" },
      });
      p.model.connections = [
        { id: "c1", from: "src", to: "proc" },
        { id: "c2", from: "proc", to: "belt" },
        { id: "c3", from: "belt", to: "exit" },
      ];
    }, belt);
    expect(withBelt.filter((i) => i.code === "layout_overlap")).toEqual([]);
  });

  it("warns when a layout path disagrees with the transport distance", () => {
    const layout = Layout.parse({
      schemaVersion: 1,
      units: "m",
      paths: [
        {
          id: "p",
          transportLink: "belt",
          points: [
            { x: 0, y: 0 },
            { x: 0, y: 12 },
          ],
        },
      ],
    });
    const issues = issuesAfter((p) => {
      p.model.objects?.push({
        kind: "transportLink",
        id: "belt",
        name: "Belt",
        travel: {
          kind: "distance",
          distance: { value: 10, unit: "m" },
          speed: { value: 1, unit: "m/s" },
        },
        capacity: { kind: "unbounded" },
      });
      p.model.connections = [
        { id: "c1", from: "src", to: "proc" },
        { id: "c2", from: "proc", to: "belt" },
        { id: "c3", from: "belt", to: "exit" },
      ];
    }, layout);
    expect(issues.find((i) => i.code === "layout_mismatch")).toMatchObject({
      severity: "warning",
      objectId: "belt",
    });
  });
});

describe("Gate, Match, Assemble and Unbatch", () => {
  /** Puts `object` between the source and the processor. */
  const between =
    (object: NonNullable<NonNullable<ProjectInput["model"]>["objects"]>[number]): Mutator =>
    (p) => {
      p.model.entityTypes?.push({
        id: "lid",
        name: "Lid",
        attributes: { size: { type: "string", default: "s" } },
      });
      p.model.objects?.push(object);
      p.model.connections = [
        { id: "c1", from: "src", to: object.id },
        { id: "c3", from: object.id, to: "proc" },
        { id: "c2", from: "proc", to: "exit" },
      ];
    };

  it("warns when an entity type reaches a Match or Assemble that does not take it", () => {
    const issues = issuesAfter(
      between({
        kind: "assemble",
        id: "asm",
        name: "Asm",
        parts: [{ entityType: "lid", quantity: 2 }],
        outputEntityType: "part",
      }),
    );
    expect(issues.find((i) => i.code === "unaccepted_entity_type")).toMatchObject({
      severity: "warning",
      objectId: "asm",
    });
  });

  it("does not warn after an Unbatch, whose output types are not known", () => {
    const issues = issuesAfter((p) => {
      between({ kind: "unbatch", id: "apart", name: "Apart" })(p);
      p.model.objects?.push({
        kind: "assemble",
        id: "asm",
        name: "Asm",
        parts: [{ entityType: "lid", quantity: 2 }],
        outputEntityType: "part",
      });
      p.model.connections = [
        { id: "c1", from: "src", to: "apart" },
        { id: "c3", from: "apart", to: "asm" },
        { id: "c4", from: "asm", to: "proc" },
        { id: "c2", from: "proc", to: "exit" },
      ];
    });
    expect(codes(issues)).not.toContain("warning:unaccepted_entity_type");
  });

  it.each<[string, Mutator, string]>([
    [
      "a match key of different types",
      between({ kind: "match", id: "m", name: "M", entityTypes: ["part", "lid"], key: "size" }),
      "error:attribute_mismatch",
    ],
    [
      "a match key one type lacks",
      between({ kind: "match", id: "m", name: "M", entityTypes: ["part", "lid"], key: "colour" }),
      "error:attribute_mismatch",
    ],
    [
      "an unknown part type",
      between({
        kind: "assemble",
        id: "asm",
        name: "Asm",
        parts: [
          { entityType: "part", quantity: 1 },
          { entityType: "axle", quantity: 1 },
        ],
        outputEntityType: "part",
      }),
      "error:missing_entity_type",
    ],
    [
      "a gate on an unknown schedule",
      between({
        kind: "gate",
        id: "g",
        name: "G",
        control: { kind: "schedule", schedule: "night" },
      }),
      "error:unknown_reference",
    ],
    [
      "a takt shorter than a tick",
      between({
        kind: "gate",
        id: "g",
        name: "G",
        control: { kind: "takt", interval: { value: 0.1, unit: "ms" }, count: 1 },
      }),
      "error:zero_duration",
    ],
  ])("reports %s", (_name, mutate, code) => {
    expect(codes(issuesAfter(mutate))).toContain(code);
  });

  it.each([
    ["a Match of one type twice", { entityTypes: ["part", "part"] }],
    [
      "a bill of materials naming a type twice",
      {
        parts: [
          { entityType: "part", quantity: 1 },
          { entityType: "part", quantity: 2 },
        ],
      },
    ],
  ])("refuses %s at parse time", (_name, fields) => {
    const object =
      "parts" in fields
        ? { kind: "assemble", id: "x", name: "X", outputEntityType: "part", ...fields }
        : { kind: "match", id: "x", name: "X", ...fields };
    expect(
      Project.safeParse({ ...base(), model: { ...base().model, objects: [object] } }).success,
    ).toBe(false);
  });
});

describe("Move To along a layout path", () => {
  const pathLayout = (
    paths: { id: string; transportLink: string; points: { x: number; y: number }[] }[],
  ) => Layout.parse({ schemaVersion: 1, units: "m", paths });
  const withPathLink: Mutator = (p) => {
    p.model.objects?.push({
      kind: "transportLink",
      id: "belt",
      name: "Belt",
      travel: { kind: "path", path: "p", speed: { value: 2, unit: "m/s" } },
      capacity: { kind: "unbounded" },
    });
    p.model.connections = [
      { id: "c1", from: "src", to: "proc" },
      { id: "c2", from: "proc", to: "belt" },
      { id: "c3", from: "belt", to: "exit" },
    ];
  };
  const ok = pathLayout([
    {
      id: "p",
      transportLink: "belt",
      points: [
        { x: 0, y: 0 },
        { x: 3, y: 4 },
        { x: 3, y: 11 },
      ],
    },
  ]);

  it("accepts a link whose path is in the layout", () => {
    expect(codes(issuesAfter(withPathLink, ok))).toEqual([]);
  });

  it.each<[string, Layout | undefined, string]>([
    ["the layout lacks the path", pathLayout([]), 'path "p"'],
    ["no layout is given", undefined, 'path "p"'],
  ])("names the missing path when %s", (_, layout, named) => {
    const issue = issuesAfter(withPathLink, layout).find((i) => i.code === "missing_path");
    expect(issue).toMatchObject({ severity: "error", objectId: "belt" });
    expect(issue?.message).toContain(named);
  });

  it("refuses a path drawn for another link", () => {
    const other = pathLayout([
      {
        id: "p",
        transportLink: "proc",
        points: [
          { x: 0, y: 0 },
          { x: 0, y: 1 },
        ],
      },
    ]);
    const issue = issuesAfter(withPathLink, other).find((i) => i.code === "missing_path");
    expect(issue).toMatchObject({ severity: "error", objectId: "belt" });
  });

  it("compiles travel time from the path length and speed", () => {
    const input = clone(base()) as Parameters<Mutator>[0];
    withPathLink(input);
    const project = Project.parse(input);
    expect(compile(project).ok).toBe(false);
    const r = compile(project, { layout: ok });
    if (!r.ok) throw new Error(r.issues.map((i) => i.message).join("; "));
    const belt = r.engineModel.nodes.find((n) => n.id === "belt");
    // 5 m + 7 m = 12 m at 2 m/s = 6 s.
    expect(belt).toMatchObject({ travel: { kind: "constant", ticks: 6000 } });
    const longer = pathLayout([
      {
        id: "p",
        transportLink: "belt",
        points: [
          { x: 0, y: 0 },
          { x: 0, y: 20 },
        ],
      },
    ]);
    const r2 = compile(project, { layout: longer });
    expect(r2.ok && r2.modelHash).not.toBe(r.modelHash);
  });
});

describe("parseProject", () => {
  it("classifies unit and distribution errors and names the object", () => {
    const input = clone(base()) as { model: { objects: Record<string, unknown>[] } };
    Object.assign(input.model.objects[1] ?? {}, {
      processTime: { kind: "constant", value: 3, unit: "m" },
    });
    const r = parseProject(input);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.issues[0]).toMatchObject({ code: "unit_mismatch", objectId: "proc" });

    Object.assign(input.model.objects[1] ?? {}, {
      processTime: { kind: "uniform", min: 3, max: 1, unit: "s" },
    });
    const r2 = parseProject(input);
    expect(r2.ok ? null : r2.issues[0]?.code).toBe("invalid_distribution");
  });
});

describe("compile", () => {
  it("refuses invalid models and returns their issues", () => {
    const input = clone(base()) as Parameters<Mutator>[0];
    input.model.connections?.pop();
    const r = compile(Project.parse(input));
    expect(r.ok).toBe(false);
  });

  it("converts durations to ticks once", () => {
    const r = compile(Project.parse(base()));
    if (!r.ok) throw new Error("compile failed");
    const src = r.engineModel.nodes[0];
    expect(src).toMatchObject({
      kind: "source",
      interarrival: { kind: "constant", ticks: 5000 },
      next: 1,
    });
  });
});

describe("queue timeouts", () => {
  /** A queue between the source and the processor, timing out with `then`, its outputs `outs`. */
  const withTimeout =
    (then: { kind: "leave" } | { kind: "divert"; to: string }, outs: string[]): Mutator =>
    (p) => {
      p.model.objects?.push({
        kind: "queue",
        id: "q",
        name: "Q",
        capacity: { kind: "unbounded" },
        timeout: { ...then, after: c(2) },
      });
      p.model.connections = [
        { id: "c1", from: "src", to: "q" },
        ...outs.map((to, i) => ({ id: `q${i}`, from: "q", to })),
        { id: "c2", from: "proc", to: "exit" },
      ];
    };

  it("lets a diverting queue have its divert target as a second output", () => {
    const issues = issuesAfter(withTimeout({ kind: "divert", to: "exit" }, ["proc", "exit"]));
    expect(issues.filter((i) => i.severity === "error")).toEqual([]);
  });

  it("rejects a divert target that is not an output, or is the only one", () => {
    const notOutput = issuesAfter(withTimeout({ kind: "divert", to: "exit" }, ["proc"]));
    expect(codes(notOutput)).toContain("error:invalid_timeout");
    const only = issuesAfter(withTimeout({ kind: "divert", to: "proc" }, ["proc"]));
    expect(codes(only)).toContain("error:invalid_timeout");
  });

  it("keeps one output for a queue whose timed-out entities leave", () => {
    const issues = issuesAfter(withTimeout({ kind: "leave" }, ["proc", "exit"]));
    expect(codes(issues)).toContain("error:multiple_outputs");
  });

  it("warns about a timeout that rounds to 0 ms", () => {
    const issues = issuesAfter((p) => {
      withTimeout({ kind: "leave" }, ["proc"])(p);
      const q = p.model.objects?.find((o) => o.id === "q");
      if (q?.kind === "queue" && q.timeout) q.timeout.after = c(0);
    });
    expect(issues.find((i) => i.code === "zero_duration")).toMatchObject({
      severity: "warning",
      objectId: "q",
    });
  });
});

describe("Assign, condition routing and Measure end", () => {
  /** Puts `object` between the source and the processor. */
  const between =
    (object: NonNullable<NonNullable<ProjectInput["model"]>["objects"]>[number]): Mutator =>
    (p) => {
      p.model.objects?.push(object);
      p.model.connections = [
        { id: "c1", from: "src", to: object.id },
        { id: "c3", from: object.id, to: "proc" },
        { id: "c2", from: "proc", to: "exit" },
      ];
    };

  it("rejects an Assign of an attribute no type defines, or of the wrong type", () => {
    const unknown = issuesAfter(
      between({
        kind: "assign",
        id: "tag",
        name: "Tag",
        assign: [{ attribute: "colour", value: { kind: "fixed", value: "red" } }],
      }),
    );
    expect(codes(unknown)).toContain("error:attribute_mismatch");
    const wrong = issuesAfter(
      between({
        kind: "assign",
        id: "tag",
        name: "Tag",
        assign: [{ attribute: "size", value: { kind: "fixed", value: "big" } }],
      }),
    );
    expect(codes(wrong)).toContain("error:attribute_mismatch");
  });

  it("needs a number for an ordered comparison", () => {
    const issues = issuesAfter((p) => {
      p.model.objects?.push({
        kind: "router",
        id: "r",
        name: "R",
        rule: {
          kind: "condition",
          cases: [{ when: { attribute: "size", op: ">", value: "big" }, to: "proc" }],
          default: "exit",
        },
      });
      p.model.connections = [
        { id: "c1", from: "src", to: "r" },
        { id: "c3", from: "r", to: "proc" },
        { id: "c4", from: "r", to: "exit" },
        { id: "c2", from: "proc", to: "exit" },
      ];
    });
    // The old { attribute, op, value } form is read as the expression `size > "big"`, which the
    // type rules refuse (docs/expressions.md), naming the field and the offset.
    const issue = issues.find((i) => i.objectId === "r");
    expect(issue).toMatchObject({
      code: "invalid_expression",
      path: ["model", "objects", 3, "rule", "cases", 0, "when"],
    });
    expect(issue?.message).toContain(
      '> does not apply to a number and text (at character 1 of "size > "big"")',
    );
  });

  it("rejects a Measure end whose start is not a Measure start", () => {
    const issues = issuesAfter(
      between({ kind: "measureEnd", id: "tally", name: "Tally", starts: ["proc"] }),
    );
    expect(issues.find((i) => i.objectId === "tally")).toMatchObject({
      severity: "error",
      code: "unknown_reference",
    });
  });
});

describe("Walking resources", () => {
  const SIZE = { width: 1, depth: 1, height: 1 };
  const walking =
    (home: string, seize = false): Mutator =>
    (p) => {
      p.model.objects?.push({
        kind: "resourcePool",
        id: "op",
        name: "Op",
        capacity: 1,
        movement: { home, speed: { value: 1, unit: "m/s" } },
      });
      const proc = p.model.objects?.find((o) => o.id === "proc");
      if (proc?.kind === "processor") proc.resources = [{ pool: "op", quantity: 1 }];
      if (seize) {
        p.model.objects?.push({
          kind: "seize",
          id: "grab",
          name: "Grab",
          resourceSets: [[{ pool: "op", quantity: 1 }]],
          preemption: "wait",
        });
        p.model.connections = [
          { id: "c1", from: "src", to: "grab" },
          { id: "c3", from: "grab", to: "proc" },
          { id: "c2", from: "proc", to: "exit" },
        ];
      }
    };
  const placed = (ids: string[]) =>
    Layout.parse({
      schemaVersion: 1,
      units: "m",
      objects: Object.fromEntries(ids.map((id, i) => [id, { x: i * 10, y: 0, size: SIZE }])),
    });

  it("accepts a pool whose home and Services are on the floor plan", () => {
    const issues = issuesAfter(walking("op"), placed(["op", "proc"]));
    expect(issues.filter((i) => i.severity === "error")).toEqual([]);
  });

  it("needs a placement for home and every Service, and a home in the model", () => {
    expect(codes(issuesAfter(walking("op"), placed(["op"])))).toContain("error:moving_resource");
    expect(codes(issuesAfter(walking("op")))).toContain("error:moving_resource");
    expect(codes(issuesAfter(walking("nowhere"), placed(["op", "proc"])))).toContain(
      "error:unknown_reference",
    );
  });

  it("lets a Seize preempt walking units, and needs the Seize placed", () => {
    const issues = issuesAfter(walking("op", true), placed(["op", "proc", "grab"]));
    expect(issues.filter((i) => i.severity === "error")).toEqual([]);
    const unplaced = issuesAfter(walking("op", true), placed(["op", "proc"]));
    expect(unplaced.filter((i) => i.code === "moving_resource")).toMatchObject([
      { objectId: "op", message: expect.stringContaining('"grab"') },
    ]);
  });
});
