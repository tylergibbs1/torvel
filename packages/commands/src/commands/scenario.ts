import { ParameterPatch, Project, Scenario, ScenarioId, TorvelError } from "@torvel/contracts";
import type { ProjectFiles } from "@torvel/persistence";
import { z } from "zod";
import { type CommandContext, defineCommand, defineEdit, needsProject } from "../command.ts";
import { diffProjects, SemanticDiff } from "../diff.ts";
import type { Session } from "../session.ts";
import { currentFiles, ValidationSummary, validationSummary } from "./shared.ts";

const Changed = z
  .object({ revision: z.number().int(), diff: SemanticDiff, validation: ValidationSummary })
  .strict();

function withScenarios(files: ProjectFiles, scenarios: readonly unknown[]): ProjectFiles {
  const parsed = Project.safeParse({ ...files.project, scenarios });
  if (!parsed.success) {
    throw new TorvelError(
      "invalid_input",
      `Invalid scenario: ${parsed.error.issues[0]?.path.join(".")}: ${parsed.error.issues[0]?.message}`,
    );
  }
  return { project: parsed.data, layout: files.layout };
}

function indexOf(files: ProjectFiles, id: string): number {
  const i = files.project.scenarios.findIndex((s) => s.id === id);
  if (i < 0) throw new TorvelError("not_found", `No scenario "${id}". scenario.list shows them.`);
  return i;
}

function commitScenario(ctx: CommandContext, next: ProjectFiles) {
  return { ...ctx.commit(next), validation: validationSummary(next) };
}

const previewWith =
  <I>(edit: (files: ProjectFiles, input: I) => ProjectFiles) =>
  (input: I, session: Session) => {
    const files = currentFiles(session);
    return diffProjects(files, edit(files, input));
  };

export const scenarioList = defineCommand({
  name: "scenario.list",
  title: "List scenarios",
  use: "Use to see the alternatives defined on top of the baseline model.",
  description:
    'Scenarios are named sets of parameter patches over the baseline model ("baseline" is the unpatched model). Lists each with its patches.',
  scope: "read",
  ui: { label: "Scenarios", icon: "layers" },
  enabled: needsProject,
  input: {},
  output: z.object({ revision: z.number().int(), scenarios: z.array(Scenario) }).strict(),
  examples: [{ title: "List", input: {} }],
  handler: (_input, { session }) => ({
    revision: session.revision,
    scenarios: currentFiles(session).project.scenarios,
  }),
});

const createEdit = (
  files: ProjectFiles,
  input: { scenario: z.output<typeof Scenario>; copyFrom?: string | undefined },
): ProjectFiles => {
  if (files.project.scenarios.some((s) => s.id === input.scenario.id)) {
    throw new TorvelError("invalid_input", `Scenario "${input.scenario.id}" already exists`);
  }
  const base =
    input.copyFrom === undefined
      ? []
      : (files.project.scenarios[indexOf(files, input.copyFrom)]?.patches ?? []);
  const patches = [...base, ...(input.scenario.patches ?? [])];
  return withScenarios(files, [...files.project.scenarios, { ...input.scenario, patches }]);
};

export const scenarioCreate = defineEdit({
  name: "scenario.create",
  title: "Create scenario",
  use: "Use to try a what-if (different capacity, timing, routing) without editing the baseline model.",
  destructive: false,
  description:
    'Adds an alternative scenario without touching the baseline. Patches set one object field each (path into the object, e.g. ["capacity"]). copyFrom starts from another scenario\'s patches.',
  ui: { label: "New Scenario", icon: "layers-plus" },
  input: { scenario: Scenario, copyFrom: ScenarioId.optional() },
  output: Changed,
  examples: [
    {
      title: "Second assembly operator",
      input: {
        expectedRevision: 1,
        scenario: {
          id: "two_assemblers",
          name: "Two assemblers",
          patches: [{ objectId: "proc_assembly", path: ["capacity"], value: 2 }],
        },
      },
    },
  ],
  preview: previewWith(createEdit),
  handler: (input, ctx) => commitScenario(ctx, createEdit(currentFiles(ctx.session), input)),
});

const updateEdit = (
  files: ProjectFiles,
  input: {
    id: string;
    name?: string | undefined;
    description?: string | undefined;
    patches?: z.output<typeof ParameterPatch>[] | undefined;
  },
): ProjectFiles => {
  const i = indexOf(files, input.id);
  const scenarios = files.project.scenarios.map((s, k) =>
    k !== i
      ? s
      : {
          ...s,
          ...(input.name === undefined ? {} : { name: input.name }),
          ...(input.description === undefined ? {} : { description: input.description }),
          ...(input.patches === undefined ? {} : { patches: input.patches }),
        },
  );
  return withScenarios(files, scenarios);
};

export const scenarioUpdate = defineEdit({
  name: "scenario.update",
  title: "Update scenario",
  use: "Use to change an existing scenario's name or parameter patches.",
  destructive: true,
  description: "Renames a scenario or replaces its description or full patch list.",
  ui: { label: "Edit Scenario", icon: "layers" },
  input: {
    id: ScenarioId,
    name: z.string().trim().min(1).max(120).optional(),
    description: z.string().max(2000).optional(),
    patches: z.array(ParameterPatch).optional(),
  },
  output: Changed,
  examples: [
    {
      title: "Three assemblers instead",
      input: {
        expectedRevision: 2,
        id: "two_assemblers",
        patches: [{ objectId: "proc_assembly", path: ["capacity"], value: 3 }],
      },
    },
  ],
  preview: previewWith(updateEdit),
  handler: (input, ctx) => commitScenario(ctx, updateEdit(currentFiles(ctx.session), input)),
});

const removeEdit = (files: ProjectFiles, input: { id: string }): ProjectFiles => {
  const i = indexOf(files, input.id);
  return withScenarios(
    files,
    files.project.scenarios.filter((_, k) => k !== i),
  );
};

export const scenarioDelete = defineEdit({
  name: "scenario.delete",
  title: "Delete scenario",
  use: "Use to remove a scenario that is no longer needed.",
  destructive: true,
  description: "Removes a scenario. Undoable.",
  ui: { label: "Delete Scenario", icon: "trash-2" },
  input: { id: ScenarioId },
  output: Changed,
  examples: [{ title: "Delete", input: { expectedRevision: 3, id: "two_assemblers" } }],
  preview: previewWith(removeEdit),
  handler: (input, ctx) => commitScenario(ctx, removeEdit(currentFiles(ctx.session), input)),
});
