import { PROJECT_SCHEMA_VERSION, UnbuiltError } from "@unbuilt/contracts";

export type JsonObject = Record<string, unknown>;

/** Upgrades a raw `project.json` object from `from` to `from + 1`. Pure; must not mutate input. */
export interface Migration {
  readonly from: number;
  readonly migrate: (raw: JsonObject) => JsonObject;
}

export interface MigrationOutcome {
  readonly raw: JsonObject;
  /** Schema version found on disk. */
  readonly fromVersion: number;
  /** True when at least one migration ran (the file should be re-saved). */
  readonly migrated: boolean;
}

export interface Migrator {
  readonly currentVersion: number;
  readonly migrate: (raw: unknown, file: string) => MigrationOutcome;
}

/**
 * Builds a migrator from a contiguous chain of migrations ending at
 * `currentVersion`. The chain is checked once here, so a gap is a startup
 * error rather than a load-time surprise.
 */
export function createMigrator(migrations: readonly Migration[], currentVersion: number): Migrator {
  const byFrom = new Map(migrations.map((m) => [m.from, m]));
  if (byFrom.size !== migrations.length) throw new Error("Duplicate migration source version");
  const oldest = migrations.length === 0 ? currentVersion : Math.min(...byFrom.keys());
  for (let v = oldest; v < currentVersion; v++) {
    if (!byFrom.has(v)) throw new Error(`Missing migration from schema version ${v}`);
  }
  if ([...byFrom.keys()].some((v) => v >= currentVersion)) {
    throw new Error("A migration starts at or beyond the current schema version");
  }

  return {
    currentVersion,
    migrate(raw, file) {
      if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
        throw new UnbuiltError("malformed_file", `${file} must contain a JSON object`);
      }
      const version = (raw as JsonObject).schemaVersion;
      if (typeof version !== "number" || !Number.isInteger(version) || version < 0) {
        throw new UnbuiltError(
          "malformed_file",
          `${file} has no valid integer "schemaVersion"; it is not an Unbuilt project file`,
        );
      }
      if (version > currentVersion) {
        throw new UnbuiltError(
          "unsupported_schema",
          `${file} uses project schema version ${version}, newer than this Unbuilt build supports (${currentVersion}). Update Unbuilt to open it; the file was not modified.`,
        );
      }
      if (version < oldest) {
        throw new UnbuiltError(
          "unsupported_schema",
          `${file} uses project schema version ${version}, older than the oldest supported version (${oldest}).`,
        );
      }
      let current = raw as JsonObject;
      for (let v = version; v < currentVersion; v++) {
        const step = byFrom.get(v);
        if (step === undefined) throw new Error(`Missing migration from schema version ${v}`);
        current = { ...step.migrate(current), schemaVersion: v + 1 };
      }
      return { raw: current, fromVersion: version, migrated: version !== currentVersion };
    },
  };
}

/** Registered project schema migrations. Append one per schema version bump. */
export const PROJECT_MIGRATIONS: readonly Migration[] = [];

export const projectMigrator: Migrator = createMigrator(PROJECT_MIGRATIONS, PROJECT_SCHEMA_VERSION);
