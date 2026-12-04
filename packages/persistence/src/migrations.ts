import { PROJECT_SCHEMA_VERSION, TorvelError } from "@torvel/contracts";

export type JsonObject = Record<string, unknown>;

/** Upgrades a raw `project.json` object from `from` to `from + 1`. Pure; must not mutate input. */
export interface Migration {
  readonly from: number;
  readonly migrate: (raw: JsonObject) => JsonObject;
}

/**
 * A default that changes simulation results (queue discipline, tie-break, warm-up convention,
 * seed derivation, ...), changed when the project schema went from `changedIn - 1` to
 * `changedIn`. Projects saved before keep their numbers: migrating them runs `pin`, which writes
 * the old value explicitly wherever the project left the field to the default.
 */
export interface ResultDefaultChange {
  readonly changedIn: number;
  /** What changed, for reviewers: "queue discipline default fifo → lifo". */
  readonly what: string;
  /** Writes the old value where the field is absent. Pure; must not mutate input. */
  readonly pin: (raw: JsonObject) => JsonObject;
}

const isObject = (v: unknown): v is JsonObject =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Pins `field` to `oldValue` on every model object of `kind` that leaves it unset. */
export function pinObjectField(
  kind: string,
  field: string,
  oldValue: unknown,
): ResultDefaultChange["pin"] {
  return (raw) => {
    const model = raw.model;
    if (!isObject(model) || !Array.isArray(model.objects)) return raw;
    const objects = model.objects.map((o: unknown) =>
      isObject(o) && o.kind === kind && !(field in o) ? { ...o, [field]: oldValue } : o,
    );
    return { ...raw, model: { ...model, objects } };
  };
}

/** Pins a run setting to `oldValue` when the project leaves it unset. */
export function pinRunSetting(field: string, oldValue: unknown): ResultDefaultChange["pin"] {
  return (raw) => {
    const settings = isObject(raw.runSettings) ? raw.runSettings : {};
    return field in settings ? raw : { ...raw, runSettings: { ...settings, [field]: oldValue } };
  };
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
export function createMigrator(
  migrations: readonly Migration[],
  currentVersion: number,
  resultDefaults: readonly ResultDefaultChange[] = [],
): Migrator {
  const byFrom = new Map(migrations.map((m) => [m.from, m]));
  if (byFrom.size !== migrations.length) throw new Error("Duplicate migration source version");
  const oldest = migrations.length === 0 ? currentVersion : Math.min(...byFrom.keys());
  for (let v = oldest; v < currentVersion; v++) {
    if (!byFrom.has(v)) throw new Error(`Missing migration from schema version ${v}`);
  }
  if ([...byFrom.keys()].some((v) => v >= currentVersion)) {
    throw new Error("A migration starts at or beyond the current schema version");
  }
  for (const change of resultDefaults) {
    if (
      !Number.isInteger(change.changedIn) ||
      change.changedIn <= oldest ||
      change.changedIn > currentVersion
    ) {
      throw new Error(
        `Result default change "${change.what}" is at schema version ${change.changedIn}; a changed default needs its own version: bump PROJECT_SCHEMA_VERSION and add a migration to it`,
      );
    }
  }

  return {
    currentVersion,
    migrate(raw, file) {
      if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
        throw new TorvelError("malformed_file", `${file} must contain a JSON object`);
      }
      const version = (raw as JsonObject).schemaVersion;
      if (typeof version !== "number" || !Number.isInteger(version) || version < 0) {
        throw new TorvelError(
          "malformed_file",
          `${file} has no valid integer "schemaVersion"; it is not an Torvel project file`,
        );
      }
      if (version > currentVersion) {
        throw new TorvelError(
          "unsupported_schema",
          `${file} uses project schema version ${version}, newer than this Torvel build supports (${currentVersion}). Update Torvel to open it; the file was not modified.`,
        );
      }
      if (version < oldest) {
        throw new TorvelError(
          "unsupported_schema",
          `${file} uses project schema version ${version}, older than the oldest supported version (${oldest}).`,
        );
      }
      let current = raw as JsonObject;
      for (let v = version; v < currentVersion; v++) {
        const step = byFrom.get(v);
        if (step === undefined) throw new Error(`Missing migration from schema version ${v}`);
        current = step.migrate(current);
        for (const change of resultDefaults) {
          if (change.changedIn === v + 1) current = change.pin(current);
        }
        current = { ...current, schemaVersion: v + 1 };
      }
      return { raw: current, fromVersion: version, migrated: version !== currentVersion };
    },
  };
}

/** Registered project schema migrations. Append one per schema version bump. */
export const PROJECT_MIGRATIONS: readonly Migration[] = [];

/**
 * Result-affecting defaults that changed, newest last. Changing a default in the project schema
 * fails the project-defaults snapshot test until the schema version is bumped; add the old
 * value here in the same change so saved projects keep their results.
 */
export const PROJECT_RESULT_DEFAULTS: readonly ResultDefaultChange[] = [];

export const projectMigrator: Migrator = createMigrator(
  PROJECT_MIGRATIONS,
  PROJECT_SCHEMA_VERSION,
  PROJECT_RESULT_DEFAULTS,
);
