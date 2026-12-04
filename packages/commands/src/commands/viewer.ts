import {
  canonicalJson,
  inViewerRange,
  type ParameterPatch,
  Project,
  Scenario,
  ScenarioId,
  ScenarioRef,
  TorvelError,
  ViewerParameter,
  ViewerParameterId,
  ViewerState,
  viewerParameterApplies,
} from "@torvel/contracts";
import {
  scenarioSetsParameter,
  validateViewerParameters,
  viewerParameterValue,
} from "@torvel/model";
import { type ProjectFiles, writeFileAtomic } from "@torvel/persistence";
import { z } from "zod";
import { defineCommand, defineEdit, type Enabled, needsProject } from "../command.ts";
import { diffProjects, SemanticDiff } from "../diff.ts";
import type { Session } from "../session.ts";
import { currentFiles, ValidationSummary, validationSummary } from "./shared.ts";

/** Viewer changes exist only while the project is open read-only. */
function needsViewer(session: Session): Enabled {
  const open = needsProject(session);
  if (!open.ok || session.document?.access === "view") return open;
  return {
    ok: false,
    code: "command_disabled",
    reason:
      "Viewer changes apply to a project opened read-only (project.open with readOnly). With the project open for editing, change the scenario itself (scenario.update).",
  };
}

const parametersOf = (project: Project): readonly ViewerParameter[] =>
  project.viewerParameters ?? [];

function stateOf(session: Session, scenario: ScenarioRef): z.output<typeof ViewerState> {
  const doc = session.requireDoc();
  const project = doc.files.project;
  if (scenario !== "baseline" && !project.scenarios.some((s) => s.id === scenario)) {
    throw new TorvelError("not_found", `No scenario "${scenario}". scenario.list shows them.`);
  }
  const values = session.viewer.current.get(scenario);
  const ran = session.viewer.latestRun(scenario);
  return {
    access: doc.access,
    scenario,
    parameters: parametersOf(project)
      .filter((p) => viewerParameterApplies(p, scenario))
      .map((p) => {
        const saved = viewerParameterValue(project, p, scenario);
        const set = values?.get(p.id);
        return {
          id: p.id,
          label: p.label,
          ...(p.description === undefined ? {} : { description: p.description }),
          objectId: p.objectId,
          path: p.path,
          range: p.range,
          saved,
          savedIn: scenarioSetsParameter(project, p, scenario) ? "scenario" : "project",
          value: set ?? saved,
          changed: set !== undefined,
          lastRun: ran === null ? null : (ran.get(p.id) ?? saved),
        };
      }),
  };
}

const ScenarioInput = ScenarioRef.default("baseline").describe(
  'The scenario the values apply to; "baseline" is the base model.',
);

export const viewerParameters = defineCommand({
  name: "viewer.parameters",
  title: "List viewer parameters",
  use: "Use to see which parameters a viewer (the project opened read-only) may change in a scenario, their bounds, and the values runs use now.",
  description:
    "Lists the project's viewer parameters that apply to the scenario, each with its range, its saved value and the value runs use (the viewer's change, else saved).",
  scope: "read",
  ui: { label: "Viewer Parameters", icon: "parameters" },
  enabled: needsProject,
  input: { scenario: ScenarioInput },
  output: ViewerState,
  examples: [
    { title: "Baseline", input: {} },
    { title: "One scenario", input: { scenario: "two_assemblers" } },
  ],
  handler: (input, { session }) => stateOf(session, input.scenario),
});

export const viewerSet = defineCommand({
  name: "viewer.set",
  title: "Set viewer parameters",
  use: "Use with the project open read-only to try a what-if on the parameters the project lets a viewer change, before simulation.start or experiment.run.",
  description:
    "Sets viewer parameters for one scenario, each within its range (null goes back to the saved value). The project is never changed: the values live in this session, runs and experiments of that scenario use them, and viewer.export_scenario writes them out as a new scenario.",
  scope: "run",
  effects: { destructive: false, idempotent: true, openWorld: false },
  ui: { label: "Set Viewer Parameters", icon: "parameters" },
  enabled: needsViewer,
  input: {
    scenario: ScenarioInput,
    values: z
      .record(ViewerParameterId, z.number().nullable())
      .describe("Parameter id → value, or null for the saved value."),
  },
  output: ViewerState,
  examples: [
    { title: "Three operators", input: { values: { operators: 3 } } },
    { title: "Back to saved", input: { scenario: "two_assemblers", values: { operators: null } } },
  ],
  handler: (input, { session }) => {
    const project = session.requireDoc().files.project;
    const allowed = new Map(
      parametersOf(project)
        .filter((p) => viewerParameterApplies(p, input.scenario))
        .map((p) => [p.id as string, p]),
    );
    // Check every value before setting any, so a bad one leaves the others as they were.
    const entries = Object.entries(input.values).map(([id, value]) => {
      const p = allowed.get(id);
      if (p === undefined) {
        throw new TorvelError(
          "invalid_input",
          `"${id}" is not a viewer parameter of ${input.scenario}. viewer.parameters lists them.`,
        );
      }
      if (value !== null && !inViewerRange(p.range, value)) {
        const { min, max, integer } = p.range;
        throw new TorvelError(
          "invalid_input",
          `${p.label} must be ${integer ? "a whole number " : ""}from ${min} to ${max}; got ${value}.`,
        );
      }
      return [p.id, value] as const;
    });
    for (const [id, value] of entries) {
      if (value === null) session.viewer.unset(input.scenario, id);
      else session.viewer.set(input.scenario, id, value);
    }
    return stateOf(session, input.scenario);
  },
});

export const viewerReset = defineCommand({
  name: "viewer.reset",
  title: "Reset viewer parameters",
  use: "Use to drop a viewer's what-if changes and run the saved values again.",
  description: "Clears the viewer's changes for one scenario, or for every scenario.",
  scope: "run",
  effects: { destructive: true, idempotent: true, openWorld: false },
  ui: { label: "Reset Viewer Parameters", icon: "undo" },
  enabled: needsViewer,
  input: {
    scenario: ScenarioRef.optional().describe("Only this scenario; default every scenario."),
  },
  output: z.object({ cleared: z.enum(["one", "all"]) }).strict(),
  examples: [{ title: "Everything", input: {} }],
  handler: (input, { session }) => {
    session.viewer.clear(input.scenario);
    return { cleared: input.scenario === undefined ? ("all" as const) : ("one" as const) };
  },
});

/** The scenario a viewer's changes describe: the scenario's own patches, then the changes. */
function exportedScenario(
  session: Session,
  from: ScenarioRef,
  head: { id: ScenarioId; name: string; description?: string | undefined },
): Scenario {
  const project = session.requireDoc().files.project;
  const values = session.viewer.current.get(from);
  if (values === undefined) {
    throw new TorvelError(
      "invalid_input",
      `No viewer changes in ${from}. viewer.set some first; viewer.parameters shows them.`,
    );
  }
  const byId = new Map(parametersOf(project).map((p) => [p.id as string, p]));
  const own =
    from === "baseline" ? [] : (project.scenarios.find((s) => s.id === from)?.patches ?? []);
  const changes: ParameterPatch[] = [...values].flatMap(([id, value]) => {
    const p = byId.get(id);
    return p ? [{ objectId: p.objectId, path: [...p.path], value }] : [];
  });
  return Scenario.parse({
    id: head.id,
    name: head.name,
    ...(head.description === undefined ? {} : { description: head.description }),
    patches: [...own, ...changes],
  });
}

export const viewerExportScenario = defineCommand({
  name: "viewer.export_scenario",
  title: "Export viewer changes as a scenario",
  use: "Use to hand a viewer's what-if to the model's owner: one scenario file they can add with scenario.create.",
  description:
    "Writes the viewer's changes in one scenario as a new scenario (that scenario's own patches, then the changes) to a JSON file. The project is not changed. Its content is the `scenario` input of scenario.create.",
  scope: "export",
  effects: { destructive: true, idempotent: true, openWorld: true },
  ui: { label: "Export Scenario", icon: "download" },
  enabled: needsViewer,
  input: {
    from: ScenarioInput,
    id: ScenarioId.describe("Id of the new scenario."),
    name: z.string().trim().min(1).max(120),
    description: z.string().max(2000).optional(),
    path: z.string().min(1).describe("Where to write the .json file."),
  },
  output: z.object({ path: z.string(), scenario: Scenario }).strict(),
  examples: [
    {
      title: "Three operators, for review",
      input: { id: "three_operators", name: "Three operators", path: "./three-operators.json" },
    },
  ],
  handler: async (input, { session, actor }) => {
    const scenario = exportedScenario(session, input.from, input);
    const path = session.resolvePath(actor, input.path);
    await writeFileAtomic(path, `${canonicalJson(scenario)}\n`);
    return { path, scenario };
  },
});

const Changed = z
  .object({ revision: z.number().int(), diff: SemanticDiff, validation: ValidationSummary })
  .strict();

function withParameters(files: ProjectFiles, list: readonly ViewerParameter[]): ProjectFiles {
  const { viewerParameters: _drop, ...rest } = files.project;
  const project = Project.parse(list.length === 0 ? rest : { ...rest, viewerParameters: list });
  const next = { ...files, project };
  const issues = validateViewerParameters(project).filter((i) => i.severity === "error");
  if (issues.length > 0) {
    throw new TorvelError(
      "invalid_input",
      issues[0]?.message ?? "Invalid viewer parameter",
      issues,
    );
  }
  return next;
}

const allowEdit = (files: ProjectFiles, input: { parameter: ViewerParameter }) =>
  withParameters(files, [
    ...parametersOf(files.project).filter((p) => p.id !== input.parameter.id),
    input.parameter,
  ]);

const disallowEdit = (files: ProjectFiles, input: { id: ViewerParameterId }) => {
  if (!parametersOf(files.project).some((p) => p.id === input.id)) {
    throw new TorvelError("not_found", `No viewer parameter "${input.id}".`);
  }
  return withParameters(
    files,
    parametersOf(files.project).filter((p) => p.id !== input.id),
  );
};

export const viewerAllow = defineEdit({
  name: "viewer.allow",
  title: "Allow a viewer parameter",
  use: "Use to let people who open the project read-only change one field (headcount, capacity, a time) within bounds, in some or all scenarios.",
  destructive: false,
  description:
    "Adds or replaces a viewer parameter: one object field (path into the object), its range, and the scenarios it applies to (all when omitted). Both ends of the range must give a valid model. Undoable.",
  ui: { label: "Allow Viewer Parameter", icon: "parameters" },
  input: { parameter: ViewerParameter },
  output: Changed,
  examples: [
    {
      title: "Operators, 1 to 6",
      input: {
        expectedRevision: 1,
        parameter: {
          id: "operators",
          label: "Assembly operators",
          objectId: "pool_operators",
          path: ["capacity"],
          range: { kind: "number", min: 1, max: 6, integer: true },
        },
      },
    },
  ],
  preview: (input, session) => {
    const files = currentFiles(session);
    return diffProjects(files, allowEdit(files, input));
  },
  handler: (input, ctx) => {
    const next = allowEdit(currentFiles(ctx.session), input);
    return { ...ctx.commit(next), validation: validationSummary(next) };
  },
});

export const viewerDisallow = defineEdit({
  name: "viewer.disallow",
  title: "Remove a viewer parameter",
  use: "Use to stop viewers changing a field.",
  destructive: true,
  description: "Removes a viewer parameter. Undoable.",
  ui: { label: "Remove Viewer Parameter", icon: "trash" },
  input: { id: ViewerParameterId },
  output: Changed,
  examples: [{ title: "Operators", input: { expectedRevision: 2, id: "operators" } }],
  preview: (input, session) => {
    const files = currentFiles(session);
    return diffProjects(files, disallowEdit(files, input));
  },
  handler: (input, ctx) => {
    const next = disallowEdit(currentFiles(ctx.session), input);
    return { ...ctx.commit(next), validation: validationSummary(next) };
  },
});
