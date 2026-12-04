import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import {
  emptyLayout,
  LAYOUT_SCHEMA_VERSION,
  type Layout,
  type Project,
  TorvelError,
} from "@torvel/contracts";
import { DynamicsDocument, emptyDynamics, isEmptyDynamics } from "@torvel/hybrid";
import { parseLayout, parseProject } from "@torvel/model";
import { type FileContent, writeFilesAtomic } from "./atomic-write.ts";
import { serializeDocument } from "./document.ts";
import { readJsonFile, readTextFile } from "./json-file.ts";
import { projectMigrator } from "./migrations.ts";
import { inlineTableFiles, removeFiles, splitTableFiles, writeTableFiles } from "./table-files.ts";

export const PROJECT_FILE = "project.json";
export const LAYOUT_FILE = "layout.json";
/** System dynamics and agent-based parts with their diagrams; absent means none. */
const DYNAMICS_FILE = "dynamics.json";
export const ASSETS_DIR = "assets";
export const RUNS_DIR = "runs";

/** The documents that make up a project's content. */
export interface ProjectFiles {
  readonly project: Project;
  readonly layout: Layout;
  readonly dynamics: DynamicsDocument;
}

export interface LoadedProject extends ProjectFiles {
  readonly dir: string;
  /** Schema version found on disk when it was migrated, else null. */
  readonly migratedFrom: number | null;
  /** Tables whose CSV file was edited outside Torvel since the last save (read as they are now). */
  readonly tablesChangedOnDisk: readonly string[];
}

export { emptyLayout };

/** Parses already-read raw documents (migrating the project) into typed project files. */
export function parseProjectFiles(
  rawProject: unknown,
  rawLayout: unknown | null,
  rawDynamics: unknown | null,
  where: string,
): ProjectFiles & { readonly migratedFrom: number | null } {
  const projectFile = join(where, PROJECT_FILE);
  const migration = projectMigrator.migrate(rawProject, projectFile);
  const project = parseProject(migration.raw);
  if (!project.ok) {
    throw new TorvelError(
      "malformed_file",
      `${projectFile} does not match the project schema (${project.issues.length} issue(s))`,
      project.issues,
    );
  }
  let layout = emptyLayout();
  if (rawLayout !== null) {
    const layoutFile = join(where, LAYOUT_FILE);
    const version = (rawLayout as { schemaVersion?: unknown } | null)?.schemaVersion;
    if (typeof version === "number" && version > LAYOUT_SCHEMA_VERSION) {
      throw new TorvelError(
        "unsupported_schema",
        `${layoutFile} uses layout schema version ${version}, newer than supported (${LAYOUT_SCHEMA_VERSION}); the file was not modified.`,
      );
    }
    const parsed = parseLayout(rawLayout);
    if (!parsed.ok) {
      throw new TorvelError(
        "malformed_file",
        `${layoutFile} does not match the layout schema (${parsed.issues.length} issue(s))`,
        parsed.issues,
      );
    }
    layout = parsed.value;
  }
  return {
    project: project.value,
    layout,
    dynamics: parseDynamics(rawDynamics, where),
    migratedFrom: migration.migrated ? migration.fromVersion : null,
  };
}

function parseDynamics(raw: unknown | null, where: string): DynamicsDocument {
  if (raw === null) return emptyDynamics();
  const file = join(where, DYNAMICS_FILE);
  const version = (raw as { schemaVersion?: unknown } | null)?.schemaVersion;
  if (typeof version === "number" && version > 1) {
    throw new TorvelError(
      "unsupported_schema",
      `${file} uses dynamics schema version ${version}, newer than supported (1); the file was not modified.`,
    );
  }
  const parsed = DynamicsDocument.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new TorvelError(
      "malformed_file",
      `${file} does not match the dynamics schema: ${first?.path.join(".")}: ${first?.message}`,
    );
  }
  return parsed.data;
}

/** Reads a project directory. A missing `layout.json` means an empty layout. */
export async function readProjectDir(dir: string): Promise<LoadedProject> {
  const rawProject = await readJsonFile(join(dir, PROJECT_FILE));
  if (rawProject === null) {
    throw new TorvelError("not_found", `No ${PROJECT_FILE} in ${dir}`);
  }
  const [rawLayout, rawDynamics] = await Promise.all([
    readJsonFile(join(dir, LAYOUT_FILE)),
    readJsonFile(join(dir, DYNAMICS_FILE)),
  ]);
  const tables = await inlineTableFiles(rawProject, dir);
  return {
    dir,
    ...parseProjectFiles(tables.raw, rawLayout, rawDynamics, dir),
    tablesChangedOnDisk: tables.changedOnDisk,
  };
}

/** What a new project folder ignores in version control (see README, "Project format"). */
export const PROJECT_GITIGNORE = `# Torvel: stored simulation results are regenerable from the model.
${RUNS_DIR}/
# Temp files left by an interrupted save.
.*.tmp
`;
export const GITIGNORE_FILE = ".gitignore";

/**
 * Writes `project.json`, `layout.json` and (when it holds anything, or already
 * exists) `dynamics.json` canonically and atomically, skipping a file whose bytes
 * are already on disk (each write costs device flushes).
 * Adds the project `.gitignore` when the folder has none. Refuses to replace a
 * project file written by a newer, unsupported schema.
 */
export async function writeProjectDir(dir: string, files: ProjectFiles): Promise<void> {
  const projectPath = join(dir, PROJECT_FILE);
  const [oldProject, oldLayout, oldDynamics, oldIgnore] = await Promise.all([
    readTextFile(projectPath),
    readTextFile(join(dir, LAYOUT_FILE)),
    readTextFile(join(dir, DYNAMICS_FILE)),
    readTextFile(join(dir, GITIGNORE_FILE)),
  ]);
  const dynamics =
    oldDynamics === null && isEmptyDynamics(files.dynamics)
      ? []
      : [{ name: DYNAMICS_FILE, data: serializeDocument(files.dynamics), old: oldDynamics }];
  if (oldProject !== null) refuseNewerSchema(oldProject, projectPath);
  // Table rows go to tables/<id>.csv first, so project.json never names a file not yet written.
  const { stored, files: tableFiles } = splitTableFiles(files.project);
  const stale = await writeTableFiles(dir, tableFiles);
  const next: FileContent[] = [
    { name: LAYOUT_FILE, data: serializeDocument(files.layout), old: oldLayout },
    { name: PROJECT_FILE, data: serializeDocument(stored), old: oldProject },
    ...dynamics,
    ...(oldIgnore === null ? [{ name: GITIGNORE_FILE, data: PROJECT_GITIGNORE, old: null }] : []),
  ]
    .filter((f) => f.data !== f.old)
    .map(({ name, data }) => ({ name, data }));
  await mkdir(join(dir, ASSETS_DIR), { recursive: true });
  if (next.length > 0) await writeFilesAtomic(dir, next);
  await removeFiles(stale);
}

function refuseNewerSchema(text: string, path: string): void {
  let existing: unknown;
  try {
    existing = JSON.parse(text);
  } catch {
    // A malformed existing file holds nothing a newer build could read; replacing it is safe.
    return;
  }
  const version = (existing as { schemaVersion?: unknown } | null)?.schemaVersion;
  if (typeof version === "number" && version > projectMigrator.currentVersion) {
    throw new TorvelError(
      "unsupported_schema",
      `${path} was written with newer project schema version ${version}; refusing to overwrite it.`,
    );
  }
}
