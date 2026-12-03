import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { type Layout, type Project, UnbuiltError } from "@unbuilt/contracts";
import { parseLayout, parseProject } from "@unbuilt/model";
import { type FileContent, writeFilesAtomic } from "./atomic-write.ts";
import { serializeDocument } from "./document.ts";
import { readJsonFile, readTextFile } from "./json-file.ts";
import { projectMigrator } from "./migrations.ts";

export const PROJECT_FILE = "project.json";
export const LAYOUT_FILE = "layout.json";
export const ASSETS_DIR = "assets";
export const RUNS_DIR = "runs";
const LAYOUT_SCHEMA_VERSION = 1;

/** The two documents that make up a project's content. */
export interface ProjectFiles {
  readonly project: Project;
  readonly layout: Layout;
}

export interface LoadedProject extends ProjectFiles {
  readonly dir: string;
  /** Schema version found on disk when it was migrated, else null. */
  readonly migratedFrom: number | null;
}

export function emptyLayout(): Layout {
  return { schemaVersion: 1, units: "m", objects: {}, paths: [] };
}

/** Parses already-read raw documents (migrating the project) into typed project files. */
export function parseProjectFiles(
  rawProject: unknown,
  rawLayout: unknown | null,
  where: string,
): ProjectFiles & { readonly migratedFrom: number | null } {
  const projectFile = join(where, PROJECT_FILE);
  const migration = projectMigrator.migrate(rawProject, projectFile);
  const project = parseProject(migration.raw);
  if (!project.ok) {
    throw new UnbuiltError(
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
      throw new UnbuiltError(
        "unsupported_schema",
        `${layoutFile} uses layout schema version ${version}, newer than supported (${LAYOUT_SCHEMA_VERSION}); the file was not modified.`,
      );
    }
    const parsed = parseLayout(rawLayout);
    if (!parsed.ok) {
      throw new UnbuiltError(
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
    migratedFrom: migration.migrated ? migration.fromVersion : null,
  };
}

/** Reads a project directory. A missing `layout.json` means an empty layout. */
export async function readProjectDir(dir: string): Promise<LoadedProject> {
  const rawProject = await readJsonFile(join(dir, PROJECT_FILE));
  if (rawProject === null) {
    throw new UnbuiltError("not_found", `No ${PROJECT_FILE} in ${dir}`);
  }
  const rawLayout = await readJsonFile(join(dir, LAYOUT_FILE));
  return { dir, ...parseProjectFiles(rawProject, rawLayout, dir) };
}

/** What a new project folder ignores in version control (see README, "Project format"). */
export const PROJECT_GITIGNORE = `# Unbuilt: stored simulation results are regenerable from the model.
${RUNS_DIR}/
# Temp files left by an interrupted save.
.*.tmp
`;
export const GITIGNORE_FILE = ".gitignore";

/**
 * Writes `project.json` and `layout.json` canonically and atomically, skipping
 * a file whose bytes are already on disk (each write costs device flushes).
 * Adds the project `.gitignore` when the folder has none. Refuses to replace a
 * project file written by a newer, unsupported schema.
 */
export async function writeProjectDir(dir: string, files: ProjectFiles): Promise<void> {
  const projectPath = join(dir, PROJECT_FILE);
  const [oldProject, oldLayout, oldIgnore] = await Promise.all([
    readTextFile(projectPath),
    readTextFile(join(dir, LAYOUT_FILE)),
    readTextFile(join(dir, GITIGNORE_FILE)),
  ]);
  if (oldProject !== null) refuseNewerSchema(oldProject, projectPath);
  const next: FileContent[] = [
    { name: LAYOUT_FILE, data: serializeDocument(files.layout), old: oldLayout },
    { name: PROJECT_FILE, data: serializeDocument(files.project), old: oldProject },
    ...(oldIgnore === null ? [{ name: GITIGNORE_FILE, data: PROJECT_GITIGNORE, old: null }] : []),
  ]
    .filter((f) => f.data !== f.old)
    .map(({ name, data }) => ({ name, data }));
  await mkdir(join(dir, ASSETS_DIR), { recursive: true });
  if (next.length > 0) await writeFilesAtomic(dir, next);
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
    throw new UnbuiltError(
      "unsupported_schema",
      `${path} was written with newer project schema version ${version}; refusing to overwrite it.`,
    );
  }
}
