import { createHash } from "node:crypto";
import { mkdir, rm, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { UnbuiltError } from "@unbuilt/contracts";
import { z } from "zod";
import { writeFileAtomic } from "./atomic-write.ts";
import { serializeDocument } from "./document.ts";
import { isNotFound, readJsonFile } from "./json-file.ts";
import { PROJECT_FILE, type ProjectFiles, parseProjectFiles } from "./project-dir.ts";

const RecoveryEnvelope = z
  .object({
    recoveryVersion: z.literal(2),
    savedAt: z.iso.datetime(),
    /** Absolute project folder this copy belongs to. */
    projectDir: z.string(),
    revision: z.number().int().nonnegative(),
    project: z.unknown(),
    layout: z.unknown(),
  })
  .strict();

export interface RecoverySnapshot extends ProjectFiles {
  readonly revision: number;
}

export interface Recovery extends RecoverySnapshot {
  readonly savedAt: string;
}

export interface AppDataEnv {
  readonly platform: NodeJS.Platform;
  readonly home: string;
  readonly env: Readonly<Record<string, string | undefined>>;
}

/**
 * Per-user application data folder for Unbuilt: `UNBUILT_DATA_DIR` when set,
 * else `~/Library/Application Support/Unbuilt` (macOS), `%APPDATA%\Unbuilt`
 * (Windows) or `$XDG_DATA_HOME/Unbuilt` (default `~/.local/share/Unbuilt`).
 */
export function defaultAppDataDir(
  from: AppDataEnv = { platform: process.platform, home: homedir(), env: process.env },
): string {
  const { platform, home, env } = from;
  if (env.UNBUILT_DATA_DIR) return env.UNBUILT_DATA_DIR;
  if (platform === "darwin") return join(home, "Library", "Application Support", "Unbuilt");
  if (platform === "win32") return join(env.APPDATA ?? join(home, "AppData", "Roaming"), "Unbuilt");
  return join(env.XDG_DATA_HOME ?? join(home, ".local", "share"), "Unbuilt");
}

/**
 * Crash-recovery copies of unsaved work, kept outside project folders (so
 * those stay clean and version-controllable) as
 * `<dir>/<sha256(absolute project path)>.json`.
 */
export class RecoveryStore {
  readonly dir: string;

  constructor(dir: string) {
    if (!isAbsolute(dir)) throw new Error(`Recovery folder must be absolute: ${dir}`);
    this.dir = dir;
  }

  /** `<app data>/recovery`, see `defaultAppDataDir`. */
  static atDefaultLocation(): RecoveryStore {
    return new RecoveryStore(join(defaultAppDataDir(), "recovery"));
  }

  fileFor(projectDir: string): string {
    const digest = createHash("sha256").update(resolve(projectDir)).digest("hex");
    return join(this.dir, `${digest}.json`);
  }

  async write(projectDir: string, snapshot: RecoverySnapshot): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    await writeFileAtomic(
      this.fileFor(projectDir),
      serializeDocument({
        recoveryVersion: 2,
        savedAt: new Date().toISOString(),
        projectDir: resolve(projectDir),
        revision: snapshot.revision,
        project: snapshot.project,
        layout: snapshot.layout,
      }),
    );
  }

  /** The recovery copy for a project, if any. A damaged copy fails with `malformed_file`. */
  async read(projectDir: string): Promise<Recovery | null> {
    const file = this.fileFor(projectDir);
    const raw = await readJsonFile(file);
    if (raw === null) return null;
    const envelope = RecoveryEnvelope.safeParse(raw);
    if (!envelope.success || envelope.data.projectDir !== resolve(projectDir)) {
      throw new UnbuiltError("malformed_file", `${file} is not a recovery copy of ${projectDir}`);
    }
    const files = parseProjectFiles(envelope.data.project, envelope.data.layout, projectDir);
    return {
      project: files.project,
      layout: files.layout,
      revision: envelope.data.revision,
      savedAt: envelope.data.savedAt,
    };
  }

  /**
   * The recovery copy only when it is newer than the saved `project.json`;
   * an older (or damaged) copy is stale and is deleted.
   */
  async readNewerThanSaved(projectDir: string): Promise<Recovery | null> {
    let recovery: Recovery | null;
    try {
      recovery = await this.read(projectDir);
    } catch (err) {
      if (!(err instanceof UnbuiltError && err.code === "malformed_file")) throw err;
      await this.clear(projectDir);
      return null;
    }
    if (recovery === null) return null;
    const savedMs = await stat(join(projectDir, PROJECT_FILE)).then(
      (s) => Math.floor(s.mtimeMs),
      (err: unknown) => {
        if (isNotFound(err)) return Number.NEGATIVE_INFINITY;
        throw err;
      },
    );
    // savedAt has millisecond resolution, so a copy from the same millisecond as the save counts as newer.
    if (Date.parse(recovery.savedAt) >= savedMs) return recovery;
    await this.clear(projectDir);
    return null;
  }

  async clear(projectDir: string): Promise<void> {
    await rm(this.fileFor(projectDir), { force: true });
  }
}

/**
 * Debounced autosave: `schedule` records the latest snapshot and writes it
 * after `delayMs` of quiet. Writes never overlap. `flush` writes any scheduled
 * snapshot now and resolves once every write so far has finished, so callers
 * (and tests) can await durability instead of guessing with a timer.
 */
export class Autosaver<T> {
  private pending: T | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private writing: Promise<void> = Promise.resolve();
  private readonly write: (s: T) => Promise<void>;
  private readonly delayMs: number;
  private readonly onError: (err: unknown) => void;

  constructor(options: {
    write: (s: T) => Promise<void>;
    delayMs: number;
    onError: (err: unknown) => void;
  }) {
    this.write = options.write;
    this.delayMs = options.delayMs;
    this.onError = options.onError;
  }

  schedule(snapshot: T): void {
    this.pending = snapshot;
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      void this.flush();
    }, this.delayMs);
  }

  /** Drops any scheduled snapshot (e.g. after an explicit save) and waits for a write in flight. */
  async cancel(): Promise<void> {
    this.pending = null;
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    await this.writing;
  }

  async flush(): Promise<void> {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    const snapshot = this.pending;
    this.pending = null;
    if (snapshot !== null) {
      this.writing = this.writing.then(() => this.write(snapshot)).catch(this.onError);
    }
    await this.writing;
  }
}
