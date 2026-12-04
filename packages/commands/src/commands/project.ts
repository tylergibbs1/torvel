import { realpathSync } from "node:fs";
import { resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { Layout, Project, TorvelError } from "@torvel/contracts";
import { loadSample, SAMPLE_NAMES, SAMPLES_DIR } from "@torvel/fixtures";
import { emptyDynamics } from "@torvel/hybrid";
import { baseModelHash } from "@torvel/model";
import { emptyLayout, readProjectDir, writeProjectDir } from "@torvel/persistence";
import { z } from "zod";
import { actorLabel } from "../actor.ts";
import { defineCommand, needsEditable, needsProject } from "../command.ts";
import type { Session } from "../session.ts";
import { DiscardUnsaved } from "./shared.ts";

const ProjectInfo = z.discriminatedUnion("open", [
  z.object({ open: z.literal(false), revision: z.number().int() }).strict(),
  z
    .object({
      open: z.literal(true),
      revision: z.number().int(),
      name: z.string(),
      description: z.string().nullable(),
      dir: z.string().nullable(),
      dirty: z.boolean(),
      /** True in viewer mode (project.open readOnly): run and inspect only, edits and saves refused. */
      readOnly: z.boolean(),
      /** SHA-256 of the base model (no scenario patches); an experiment's results.get reports the same as baseModelHash, so equal means its results are current. */
      modelHash: z.string(),
      schemaVersion: z.number().int(),
      objects: z.number().int(),
      connections: z.number().int(),
      scenarios: z.number().int(),
      canUndo: z.boolean(),
      canRedo: z.boolean(),
      agentScopes: z.array(z.string()),
    })
    .strict(),
]);

function info(session: Session): z.input<typeof ProjectInfo> {
  const doc = session.document;
  if (doc === null) return { open: false, revision: session.revision };
  const p = doc.files.project;
  return {
    open: true,
    revision: session.revision,
    name: p.name,
    description: p.description ?? null,
    dir: doc.dir,
    dirty: session.isDirty(),
    readOnly: doc.access === "view",
    modelHash: baseModelHash(p),
    schemaVersion: p.schemaVersion,
    objects: p.model.objects.length,
    connections: p.model.connections.length,
    scenarios: p.scenarios.length,
    canUndo: session.history.canUndo,
    canRedo: session.history.canRedo,
    agentScopes: [...session.agentPolicy.granted],
  };
}

export const projectInfo = defineCommand({
  name: "project.info",
  title: "Project info",
  use: "Use any time to learn the current revision (for expectedRevision), whether there are unsaved changes and the project's size.",
  description:
    "Summary of the open project: name, directory, current revision (use it as expectedRevision for edits), unsaved-changes flag and counts. Safe to call any time.",
  scope: "read",
  ui: { label: "Project Info", icon: "info" },
  input: {},
  output: ProjectInfo,
  examples: [{ title: "Show the open project", input: {} }],
  handler: (_input, { session }) => info(session),
});

export const projectGet = defineCommand({
  name: "project.get",
  title: "Get project document",
  use: "Use only when you need the entire document; prefer model.inspect and model.get_object for targeted reads.",
  description:
    "The complete open project (project.json content: model, scenarios, run settings) and layout, with the revision. Prefer model.inspect / model.get_object for targeted reads.",
  scope: "read",
  ui: { label: "Project Document", icon: "code" },
  enabled: needsProject,
  input: {},
  output: z.object({ revision: z.number().int(), project: Project, layout: Layout }).strict(),
  examples: [{ title: "Whole document", input: {} }],
  handler: (_input, { session }) => {
    const { project, layout } = session.requireDoc().files;
    return { revision: session.revision, project, layout };
  },
});

const Opened = z
  .object({
    revision: z.number().int(),
    name: z.string(),
    dir: z.string().nullable(),
    migratedFrom: z.number().int().nullable(),
    /** Tables whose tables/<id>.csv was edited outside Torvel since the last save. */
    tablesChangedOnDisk: z.array(z.string()).optional(),
    recovered: z.boolean(),
    recoveryAvailable: z
      .object({ savedAt: z.string(), revision: z.number().int() })
      .strict()
      .nullable(),
  })
  .strict();

export const projectNew = defineCommand({
  name: "project.new",
  title: "New project",
  use: "Use to start modelling from scratch.",
  description:
    "Starts an empty, unsaved project (8 h horizon by default). Save it with project.save and a path.",
  scope: "write",
  effects: { destructive: true, idempotent: false, openWorld: false },
  ui: {
    label: "New Project",
    icon: "file-plus",
    toolbar: { group: "file", order: 1 },
    key: "Mod+N",
  },
  input: {
    name: z.string().trim().min(1).max(120),
    description: z.string().max(4000).optional(),
    discardUnsaved: DiscardUnsaved,
  },
  output: Opened,
  examples: [{ title: "Empty project", input: { name: "Line 2 redesign" } }],
  handler: (input, { session, actor }) => {
    session.ensureDiscardable(input.discardUnsaved);
    const project = Project.parse({
      schemaVersion: 1,
      name: input.name,
      ...(input.description === undefined ? {} : { description: input.description }),
      model: {},
      runSettings: { horizon: { value: 8, unit: "h" } },
    });
    const revision = session.replaceDocument(
      {
        files: { project, layout: emptyLayout(), dynamics: emptyDynamics() },
        dir: null,
        access: "edit",
      },
      { command: "project.new", actor },
      true,
    );
    return {
      revision,
      name: project.name,
      dir: null,
      migratedFrom: null,
      recovered: false,
      recoveryAvailable: null,
    };
  },
});

export const projectOpen = defineCommand({
  name: "project.open",
  title: "Open project",
  use: "Use to load an existing project folder, or its crash-recovery copy.",
  description:
    "Opens a project directory (containing project.json, optional layout.json). Older schema versions are migrated in memory; newer ones are refused untouched. If a crash-recovery copy newer than the saved project exists (kept in the app data folder, not the project) it is reported as recoveryAvailable; pass recover: true to open it instead.",
  scope: "write",
  effects: { destructive: true, idempotent: true, openWorld: true },
  ui: {
    label: "Open Project",
    icon: "folder-open",
    toolbar: { group: "file", order: 2 },
    key: "Mod+O",
  },
  input: {
    path: z.string().min(1).describe("Project directory."),
    recover: z.boolean().default(false),
    readOnly: z
      .boolean()
      .default(false)
      .describe(
        "Viewer mode: run, inspect and export only; every edit and save is refused and results are not written to the folder.",
      ),
    discardUnsaved: DiscardUnsaved,
  },
  output: Opened,
  examples: [
    { title: "Open a project", input: { path: "./projects/line-2" } },
    {
      title: "Open the autosaved copy after a crash",
      input: { path: "./projects/line-2", recover: true },
    },
    { title: "Open read-only to review", input: { path: "./projects/line-2", readOnly: true } },
  ],
  handler: async (input, { session, actor }) => {
    session.ensureDiscardable(input.discardUnsaved);
    const dir = session.resolvePath(actor, input.path);
    const access = input.readOnly ? "view" : "edit";
    const recovery = (await session.recoveryStore?.readNewerThanSaved(dir)) ?? null;
    if (input.recover) {
      if (!recovery) throw new TorvelError("not_found", `No recovery copy for ${dir}`);
      const revision = session.replaceDocument(
        {
          files: {
            project: recovery.project,
            layout: recovery.layout,
            dynamics: recovery.dynamics,
          },
          dir,
          access,
        },
        { command: "project.open", actor },
        false,
      );
      await remember(session, dir, recovery.project.name);
      return {
        revision,
        name: recovery.project.name,
        dir,
        migratedFrom: null,
        recovered: true,
        recoveryAvailable: null,
      };
    }
    const loaded = await readProjectDir(dir);
    // A bundled sample opens as an unsaved copy, so no edit or autosave lands in it.
    const saveTo = inBundledSamples(dir) ? null : dir;
    const revision = session.replaceDocument(
      {
        files: { project: loaded.project, layout: loaded.layout, dynamics: loaded.dynamics },
        dir: saveTo,
        access,
      },
      { command: "project.open", actor },
      // A migrated project, or a table file edited outside, is unsaved until saved again.
      loaded.migratedFrom === null && loaded.tablesChangedOnDisk.length === 0,
    );
    if (saveTo !== null) await remember(session, saveTo, loaded.project.name);
    return {
      revision,
      name: loaded.project.name,
      dir: saveTo,
      migratedFrom: loaded.migratedFrom,
      ...(loaded.tablesChangedOnDisk.length > 0
        ? { tablesChangedOnDisk: [...loaded.tablesChangedOnDisk] }
        : {}),
      recovered: false,
      recoveryAvailable: recovery
        ? { savedAt: recovery.savedAt, revision: recovery.revision }
        : null,
    };
  },
});

export const projectSave = defineCommand({
  name: "project.save",
  title: "Save project",
  use: "Use to write the open project to disk, in place or to a new folder.",
  description:
    "Writes project.json and layout.json canonically and atomically. Pass path to save to a new directory (save as); required for a never-saved project.",
  scope: "write",
  effects: { destructive: true, idempotent: true, openWorld: true },
  ui: { label: "Save", icon: "save", toolbar: { group: "file", order: 3 }, key: "Mod+S" },
  enabled: needsEditable,
  input: { path: z.string().min(1).optional() },
  output: z.object({ dir: z.string(), revision: z.number().int(), savedBy: z.string() }).strict(),
  examples: [
    { title: "Save in place", input: {} },
    { title: "Save as", input: { path: "./projects/line-2-copy" } },
  ],
  handler: async (input, { session, actor }) => {
    const doc = session.requireDoc();
    const dir = input.path !== undefined ? session.resolvePath(actor, input.path) : doc.dir;
    if (dir === null) {
      throw new TorvelError("invalid_input", "This project has never been saved; pass a path.");
    }
    if (inBundledSamples(dir)) {
      throw new TorvelError(
        "unsafe_path",
        `${dir} holds the bundled samples, which tests read; save a copy elsewhere.`,
      );
    }
    await writeProjectDir(dir, doc.files);
    await session.markSaved(dir, doc.files);
    await remember(session, dir, doc.files.project.name);
    return { dir, revision: session.revision, savedBy: actorLabel(actor) };
  },
});

/** Puts a project on the recent list; a list that cannot be written never fails the command. */
async function remember(session: Session, dir: string, name: string): Promise<void> {
  await session.recent?.record(dir, name).catch(() => undefined);
}

export const projectRecent = defineCommand({
  name: "project.recent",
  title: "Recent projects",
  use: "Use to find a project folder the user worked on lately, to pass to project.open.",
  description:
    "Project folders recently opened or saved on this computer, newest first. exists is false when the folder or its project.json is gone; project.open would fail on it.",
  scope: "read",
  ui: { label: "Recent Projects", icon: "folder-open" },
  input: {},
  output: z
    .object({
      projects: z.array(
        z
          .object({ path: z.string(), name: z.string(), at: z.string(), exists: z.boolean() })
          .strict(),
      ),
    })
    .strict(),
  examples: [{ title: "Recent projects", input: {} }],
  handler: async (_input, { session }) => ({
    projects: [...((await session.recent?.list()) ?? [])],
  }),
});

const SAMPLES = fileURLToPath(SAMPLES_DIR);

/** True for the bundled samples folder or anything inside it, symlinks resolved. */
function inBundledSamples(dir: string): boolean {
  const real = (p: string) => {
    try {
      return realpathSync(p);
    } catch {
      return resolve(p);
    }
  };
  const root = real(SAMPLES);
  const target = real(dir);
  return target === root || `${target}${sep}`.startsWith(`${root}${sep}`);
}

export const sampleList = defineCommand({
  name: "sample.list",
  title: "List samples",
  use: "Use to discover bundled example projects.",
  description: "Bundled sample projects that sample.open can load.",
  scope: "read",
  ui: { label: "Samples", icon: "book" },
  input: {},
  output: z
    .object({
      samples: z.array(
        z
          .object({
            name: z.enum(SAMPLE_NAMES),
            title: z.string(),
            description: z.string(),
            objects: z.number().int(),
            scenarios: z.number().int(),
          })
          .strict(),
      ),
    })
    .strict(),
  examples: [{ title: "List samples", input: {} }],
  handler: () => ({
    samples: SAMPLE_NAMES.map((name) => {
      const { project } = loadSample(name);
      return {
        name,
        title: project.name,
        description: project.description ?? "",
        objects: project.model.objects.length,
        scenarios: project.scenarios.length,
      };
    }),
  }),
});

export const sampleOpen = defineCommand({
  name: "sample.open",
  title: "Open sample",
  use: "Use to explore Torvel or demonstrate a workflow with a ready-made model.",
  description: "Opens a bundled sample as a new unsaved project.",
  scope: "write",
  effects: { destructive: true, idempotent: true, openWorld: false },
  ui: { label: "Open Sample", icon: "book" },
  input: { name: z.enum(SAMPLE_NAMES), discardUnsaved: DiscardUnsaved },
  output: Opened,
  examples: [{ title: "Production line", input: { name: "production-line" } }],
  handler: (input, { session, actor }) => {
    session.ensureDiscardable(input.discardUnsaved);
    const { project, layout, dynamics } = loadSample(input.name);
    const revision = session.replaceDocument(
      { files: { project, layout, dynamics }, dir: null, access: "edit" },
      { command: "sample.open", actor },
      true,
    );
    return {
      revision,
      name: project.name,
      dir: null,
      migratedFrom: null,
      recovered: false,
      recoveryAvailable: null,
    };
  },
});
