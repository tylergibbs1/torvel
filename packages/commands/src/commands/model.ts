import {
  Connection,
  ModelObject,
  OBJECT_KINDS,
  Placement,
  resolveObjectKind,
  TorvelError,
  ValidationIssue,
} from "@torvel/contracts";
import { z } from "zod";
import { Alert, NewIssue, newIssues, newIssuesAlert } from "../checks.ts";
import { defineCommand, defineEdit, needsProject } from "../command.ts";
import { diffProjects, SemanticDiff } from "../diff.ts";
import { applyEdits, EditOps } from "../ops.ts";
import { unknownKindMessage } from "../suggest.ts";
import {
  allIssues,
  currentFiles,
  kindLabel,
  ValidationSummary,
  validationSummary,
} from "./shared.ts";

const KindFilter = z
  .string()
  .transform((s, ctx) => {
    const kind = resolveObjectKind(s);
    if (kind === null) {
      ctx.addIssue({
        code: "custom",
        message: `${unknownKindMessage(s)} Kinds: ${OBJECT_KINDS.join(", ")} (display labels and aliases like Service, Select Output, Move To also work).`,
      });
      return z.NEVER;
    }
    return kind;
  })
  .describe("Object kind or alias (e.g. processor, Service, queue, Select Output).");

export const modelInspect = defineCommand({
  name: "model.inspect",
  title: "Inspect model",
  use: "Use first to see the model's objects, connections and current revision before reading details or editing.",
  description:
    'Overview of the open model: every object (id, kind, display label, name), connections, entity types, tables (columns and row counts), scenarios, validation counts and the current revision. Start here before editing. Filter by kind with an alias such as "Service".',
  scope: "read",
  ui: { label: "Inspect Model", icon: "tree" },
  enabled: needsProject,
  input: { kind: KindFilter.optional() },
  output: z
    .object({
      revision: z.number().int(),
      name: z.string(),
      counts: z.record(z.string(), z.number().int()),
      objects: z.array(
        z
          .object({ id: z.string(), kind: z.string(), label: z.string(), name: z.string() })
          .strict(),
      ),
      connections: z.array(Connection),
      entityTypes: z.array(z.string()),
      tables: z.array(
        z
          .object({
            id: z.string(),
            name: z.string(),
            columns: z.array(z.string()),
            rows: z.number().int(),
          })
          .strict(),
      ),
      scenarios: z.array(
        z.object({ id: z.string(), name: z.string(), patches: z.number().int() }).strict(),
      ),
      validation: z.object({ ok: z.boolean(), errors: z.number(), warnings: z.number() }).strict(),
    })
    .strict(),
  examples: [
    { title: "Whole model", input: {} },
    { title: "Only stations (Service)", input: { kind: "Service" } },
  ],
  handler: (input, { session }) => {
    const files = currentFiles(session);
    const { model, scenarios, name } = files.project;
    const counts: Record<string, number> = {};
    for (const o of model.objects) counts[o.kind] = (counts[o.kind] ?? 0) + 1;
    const v = validationSummary(files);
    return {
      revision: session.revision,
      name,
      counts,
      objects: model.objects
        .filter((o) => input.kind === undefined || o.kind === input.kind)
        .map((o) => ({ id: o.id, kind: o.kind, label: kindLabel(o.kind), name: o.name })),
      connections: model.connections,
      entityTypes: model.entityTypes.map((t) => t.id),
      tables: (model.tables ?? []).map((t) => ({
        id: t.id,
        name: t.name,
        columns: t.columns.map((c) => `${c.name} (${c.type})`),
        rows: t.rows.length,
      })),
      scenarios: scenarios.map((s) => ({ id: s.id, name: s.name, patches: s.patches.length })),
      validation: { ok: v.ok, errors: v.errors, warnings: v.warnings },
    };
  },
});

export const modelGetObject = defineCommand({
  name: "model.get_object",
  title: "Get object",
  use: "Use to read one object's full parameters before changing it with model.apply.",
  description:
    "Full definition of one object (all parameters with units), its floor placement, incoming/outgoing connections and the validation issues that mention it.",
  scope: "read",
  ui: { label: "Get Object", icon: "cube" },
  enabled: needsProject,
  input: { id: z.string().min(1) },
  output: z
    .object({
      revision: z.number().int(),
      label: z.string(),
      object: ModelObject,
      placement: Placement.nullable(),
      incoming: z.array(Connection),
      outgoing: z.array(Connection),
      issues: z.array(ValidationIssue),
    })
    .strict(),
  examples: [{ title: "Read a station", input: { id: "proc_cutting" } }],
  handler: (input, { session }) => {
    const files = currentFiles(session);
    const object = files.project.model.objects.find((o) => o.id === input.id);
    if (!object) {
      throw new TorvelError(
        "not_found",
        `No object "${input.id}". model.inspect lists object ids.`,
      );
    }
    const conns = files.project.model.connections;
    return {
      revision: session.revision,
      label: kindLabel(object.kind),
      object,
      placement: files.layout.objects[object.id] ?? null,
      incoming: conns.filter((c) => c.to === object.id),
      outgoing: conns.filter((c) => c.from === object.id),
      issues: validationSummary(files).issues.filter((i) => i.objectId === object.id),
    };
  },
});

export const modelValidate = defineCommand({
  name: "model.validate",
  title: "Validate model",
  use: "Use after edits, or before simulation.start, to list errors and warnings with the objects they concern.",
  description:
    "Checks the model, run settings, layout and every scenario. Returns errors (block runs) and warnings, each with the object id and field path to fix.",
  scope: "read",
  ui: { label: "Validate", icon: "shield-check", toolbar: { group: "model", order: 1 } },
  enabled: needsProject,
  input: {},
  output: ValidationSummary.extend({ revision: z.number().int() }),
  examples: [{ title: "Validate", input: {} }],
  handler: (_input, { session }) => ({
    revision: session.revision,
    ...validationSummary(currentFiles(session)),
  }),
});

const OPS_DESCRIPTION =
  'Ops (fields in the schema): add_object (kind takes aliases like "Service"; placement optional), update_object (null removes an optional field), remove_object (with its connections and placement), connect, disconnect (id or from+to), set_parameter, set_layout (null placement removes it), add_entity_type, set_assumptions (replaces that object\'s), set_editor_layout, set_run_settings, set_schedule (adds, or replaces by id), remove_schedule, set_table (adds, or replaces by id; CSV files go through data.import_table), remove_table, set_pedestrian_space, set_road_network, set_markup (a level, network, wall, area or floor-plan underlay; replaces by id), remove_markup (kind and id).';

const EXAMPLE_OPS = [
  {
    op: "set_parameter" as const,
    objectId: "proc_assembly",
    path: ["capacity"],
    value: 2,
  },
];

export const modelApply = defineEdit({
  name: "model.apply",
  title: "Apply model edits",
  use: "Use to change the model (add, remove, connect or reconfigure objects) as one undoable step.",
  destructive: true,
  description: `Applies a batch of edits atomically as one undo step: all apply or none do. Returns the semantic diff, validation and newIssues (issues this edit introduced, with object names). If there are any, alert says so and MCP reports an error with applied: true; the edit is kept, so fix forward rather than resend. Preview first with model.diff (a dry run). ${OPS_DESCRIPTION}`,
  ui: { label: "Apply Edits", icon: "edit" },
  input: { ops: EditOps },
  output: z
    .object({
      revision: z.number().int(),
      diff: SemanticDiff,
      validation: ValidationSummary,
      newIssues: z.array(NewIssue),
      alert: Alert,
    })
    .strict(),
  examples: [
    { title: "Add a second assembly slot", input: { ops: EXAMPLE_OPS, expectedRevision: 1 } },
    {
      title: "Insert a buffer (Queue) between two stations",
      input: {
        expectedRevision: 1,
        ops: [
          {
            op: "add_object",
            object: {
              id: "q_new",
              name: "New buffer",
              kind: "Queue",
              capacity: { kind: "finite", value: 5 },
            },
          },
          { op: "disconnect", from: "proc_assembly", to: "proc_inspection" },
          { op: "connect", from: "proc_assembly", to: "q_new" },
          { op: "connect", from: "q_new", to: "proc_inspection" },
        ],
      },
    },
    {
      title: "A tank's high level shuts its inlet valve",
      input: {
        expectedRevision: 1,
        ops: [
          {
            op: "add_object",
            object: {
              kind: "valve",
              id: "v_in",
              name: "Inlet",
              maxRate: { value: 3, unit: "L/s" },
            },
          },
          {
            op: "add_object",
            object: {
              kind: "tank",
              id: "t1",
              name: "Tank",
              capacity: { value: 100, unit: "L" },
              thresholds: [
                {
                  kind: "high",
                  level: { value: 80, unit: "L" },
                  actions: [{ valve: "v_in", opening: 0 }],
                },
              ],
            },
          },
          { op: "connect", from: "v_in", to: "t1" },
        ],
      },
    },
    {
      title: "Draw an aisle network with a lift to a mezzanine",
      input: {
        expectedRevision: 1,
        ops: [
          {
            op: "set_markup",
            item: { kind: "level", level: { id: "mezzanine", name: "Mezzanine", elevation: 4 } },
          },
          {
            op: "set_markup",
            item: {
              kind: "network",
              network: {
                id: "aisles",
                name: "Aisles",
                nodes: [
                  { id: "dock", x: 0, y: 0 },
                  { id: "lift_low", x: 20, y: 0 },
                  { id: "lift_high", x: 20, y: 0, level: "mezzanine" },
                  { id: "pack", x: 20, y: 12, level: "mezzanine" },
                ],
                segments: [
                  { id: "main_aisle", kind: "path", from: "dock", to: "lift_low" },
                  {
                    id: "lift",
                    kind: "lift",
                    from: "lift_low",
                    to: "lift_high",
                    speed: { value: 0.5, unit: "m/s" },
                  },
                  { id: "mezz_aisle", kind: "path", from: "lift_high", to: "pack" },
                ],
              },
            },
          },
        ],
      },
    },
    {
      title: "Buffer parts in a double-deep rack that relocates blocking loads",
      input: {
        expectedRevision: 1,
        ops: [
          {
            op: "add_object",
            object: {
              id: "rack_buffer",
              name: "Buffer rack",
              kind: "Rack",
              structure: {
                kind: "rack",
                aisles: 1,
                bays: 10,
                levels: 3,
                deep: "double",
                bayWidth: { value: 1.2, unit: "m" },
                levelHeight: { value: 1.5, unit: "m" },
                aisleWidth: { value: 3, unit: "m" },
                faceDepth: { value: 1.2, unit: "m" },
              },
              handling: {
                horizontal: { value: 1.5, unit: "m/s" },
                vertical: { value: 0.5, unit: "m/s" },
              },
              blocked: "relocate",
            },
          },
          { op: "disconnect", from: "proc_assembly", to: "proc_inspection" },
          { op: "connect", from: "proc_assembly", to: "rack_buffer" },
          { op: "connect", from: "rack_buffer", to: "proc_inspection" },
        ],
      },
    },
    {
      title: "Lay a rail line with a train that carries parts from one end to the other",
      input: {
        expectedRevision: 1,
        ops: [
          {
            op: "add_object",
            object: {
              kind: "railYard",
              id: "yard",
              name: "Yard",
              nodes: [
                { id: "dock", x: 0, y: 0 },
                { id: "a", x: 200, y: 0 },
                { id: "far", x: 800, y: 0 },
              ],
              tracks: [
                { id: "load", from: "dock", to: "a" },
                { id: "unload", from: "a", to: "far" },
              ],
            },
          },
          {
            op: "add_object",
            object: {
              kind: "railTransport",
              id: "carry",
              name: "By rail",
              yard: "yard",
              loadTrack: "load",
              unloadTrack: "unload",
            },
          },
          {
            op: "add_object",
            object: {
              kind: "train",
              id: "shuttle",
              name: "Shuttle",
              yard: "yard",
              locomotive: {
                speed: { value: 10, unit: "m/s" },
                acceleration: { value: 0.5, unit: "m/s2" },
                deceleration: { value: 1, unit: "m/s2" },
              },
              cars: [{ count: 3, capacity: 4 }],
              start: { track: "load", facing: "a" },
              itinerary: [
                { kind: "load", transport: "carry", until: "available" },
                { kind: "unload", transport: "carry" },
              ],
              repeat: true,
            },
          },
          { op: "connect", from: "src", to: "carry" },
          { op: "connect", from: "carry", to: "sink" },
        ],
      },
    },
  ],
  preview: (input, session) => {
    const files = currentFiles(session);
    return diffProjects(files, applyEdits(files, input.ops));
  },
  handler: (input, ctx) => {
    const files = currentFiles(ctx.session);
    const next = applyEdits(files, input.ops);
    const { revision, diff } = ctx.commit(next);
    const added = newIssues(allIssues(files), allIssues(next), next.project.model.objects);
    return {
      revision,
      diff,
      validation: validationSummary(next),
      newIssues: added,
      alert: newIssuesAlert(revision, added),
    };
  },
});

export const modelDiff = defineCommand({
  name: "model.diff",
  title: "Preview model edits",
  use: "Use to preview what a list of model.apply ops would change without changing anything.",
  description: `Dry run of model.apply: returns the semantic diff and the validation the edits would produce, without changing anything. ${OPS_DESCRIPTION}`,
  scope: "read",
  ui: { label: "Preview Edits", icon: "compare" },
  enabled: needsProject,
  input: { ops: EditOps },
  output: z
    .object({ baseRevision: z.number().int(), diff: SemanticDiff, validation: ValidationSummary })
    .strict(),
  examples: [{ title: "Preview a capacity change", input: { ops: EXAMPLE_OPS } }],
  handler: (input, { session }) => {
    const files = currentFiles(session);
    const next = applyEdits(files, input.ops);
    return {
      baseRevision: session.revision,
      diff: diffProjects(files, next),
      validation: validationSummary(next),
    };
  },
});
