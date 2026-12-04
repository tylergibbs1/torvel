import { Project, type ProjectInput } from "@torvel/contracts";
import { executeRun, hashModel, planRun } from "@torvel/model";
import { describe, expect, it } from "vitest";
import { REFERENCE_FIXTURES } from "../src/index.ts";

// Router conditions stored before expressions ({ attribute, op, value }) load as expression text
// and simulate exactly as before: same outcomes, bit for bit, for the fixture that pinned them.

const fixture = REFERENCE_FIXTURES.find((f) => f.id === "assign-then-condition");
if (fixture === undefined) throw new Error("assign-then-condition fixture missing");
const old: ProjectInput = fixture.project;

/** The same project with each condition written as the expression it migrates to. */
function asExpressions(input: ProjectInput): ProjectInput {
  const text = JSON.stringify(input)
    .replace('{"attribute":"grade","op":"=","value":0}', '"grade = 0"')
    .replace('{"attribute":"weight","op":">","value":10}', '"weight > 10"');
  return JSON.parse(text) as ProjectInput;
}

const outcomes = (input: ProjectInput) => {
  const project = Project.parse(input);
  const planned = planRun(project, {
    settings: {
      ...project.runSettings,
      replications: 3,
      seedPolicy: { kind: "sequential", baseSeed: 9 },
    },
  });
  if (!planned.ok) throw new Error(JSON.stringify(planned.issues));
  return JSON.stringify(executeRun(planned.plan).outcomes);
};

describe("condition migration", () => {
  it("reads { attribute, op, value } as `attribute op value`", () => {
    const parsed = Project.parse(old);
    const router = parsed.model.objects.find((o) => o.kind === "router");
    expect(
      router?.kind === "router" &&
        router.rule.kind === "condition" &&
        router.rule.cases.map((c) => c.when),
    ).toEqual(["grade = 0", "weight > 10"]);
  });

  it("loads to the same model and simulates bit-identically", () => {
    expect(hashModel(Project.parse(old).model)).toBe(
      hashModel(Project.parse(asExpressions(old)).model),
    );
    expect(outcomes(old)).toBe(outcomes(asExpressions(old)));
  });

  it("writes negative numbers, quoted text and keyword names so they read back", () => {
    const when = (w: unknown) =>
      Project.parse({
        ...old,
        model: {
          ...old.model,
          objects: old.model?.objects?.map((o) =>
            o.kind === "router" && o.rule.kind === "condition"
              ? { ...o, rule: { ...o.rule, cases: [{ when: w, to: "heavy" }] } }
              : o,
          ),
        },
      }).model.objects.flatMap((o) =>
        o.kind === "router" && o.rule.kind === "condition" ? o.rule.cases.map((c) => c.when) : [],
      );
    expect(when({ attribute: "weight", op: "<", value: -2.5 })).toEqual(["weight < -2.5"]);
    expect(when({ attribute: "label", op: "=", value: 'say "hi"' })).toEqual([
      'label = "say \\"hi\\""',
    ]);
    expect(when({ attribute: "not", op: "!=", value: 1 })).toEqual(["`not` != 1"]);
  });
});
