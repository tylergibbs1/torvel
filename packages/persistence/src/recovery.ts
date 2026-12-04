import { createHash } from "node:crypto";
import { mkdir, readdir, rm, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { TorvelError } from "@torvel/contracts";
import { z } from "zod";
import { tempTarget, writeFileAtomic } from "./atomic-write.ts";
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
    /** Absent in copies written before dynamics.json existed. */
    dynamics: z.unknown().optional(),
  })
  .strict();

/** A copy's file name: the SHA-256 of its project folder. */
const COPY_NAME = /^[0-9a-f]{64}\.json$/;

/**
 * A temp file younger than this may belong to a write still running in another process (the
 * server and an MCP host share the store); a write takes seconds at worst, never this long.
 */
export const STALE_TEMP_MS = 10 * 60 * 1000;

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
 * Per-user application data folder for Torvel: `TORVEL_DATA_DIR` when set,
 * else `~/Library/Application Support/Torvel` (macOS), `%APPDATA%\Torvel`
 * (Windows) or `$XDG_DATA_HOME/Torvel` (default `~/.local/share/Torvel`).
 */
export function defaultAppDataDir(
  from: AppDataEnv = { platform: process.platform, home: homedir(), env: process.env },
): string {
  const { platform, home, env } = from;
  if (env.TORVEL_DATA_DIR) return env.TORVEL_DATA_DIR;
  if (platform === "darwin") return join(home, "Library", "Application Support", "Torvel");
  if (platform === "win32") return join(env.APPDATA ?? join(home, "AppData", "Roaming"), "Torvel");
  return join(env.XDG_DATA_HOME ?? join(home, ".local", "share"), "Torvel");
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
        dynamics: snapshot.dynamics,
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
      throw new TorvelError("malformed_file", `${file} is not a recovery copy of ${projectDir}`);
    }
    const files = parseProjectFiles(
      envelope.data.project,
      envelope.data.layout,
      envelope.data.dynamics ?? null,
      projectDir,
    );
    return {
      project: files.project,
      layout: files.layout,
      dynamics: files.dynamics,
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
      if (!(err instanceof TorvelError && err.code === "malformed_file")) throw err;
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

  /**
   * Removes temp files that writes killed mid-way left behind: only temps of recovery copies,
   * only ones older than `STALE_TEMP_MS` before `now`. Finished copies are never touched.
   */
  async removeStaleTemps(now: number = Date.now()): Promise<void> {
    const names = await readdir(this.dir).catch((err: unknown) => {
      if (isNotFound(err)) return [];
      throw err;
    });
    for (const name of names) {
      const target = tempTarget(name);
      if (target === null || !COPY_NAME.test(target)) continue;
      const file = join(this.dir, name);
      const modified = await stat(file).then(
        (s) => s.mtimeMs,
        // Another process finished or removed it meanwhile.
        (err: unknown) => {
          if (isNotFound(err)) return null;
          throw err;
        },
      );
      if (modified !== null && modified < now - STALE_TEMP_MS) await rm(file, { force: true });
    }
  }
}

/**
 * Where the autosave stands. `stored` says a copy may be on disk, so a return to the saved state
 * knows whether there is one to remove.
 */
export type AutosaveState<T> =
  | { readonly kind: "idle"; readonly stored: boolean }
  | { readonly kind: "scheduled"; readonly snapshot: T; readonly stored: boolean };

export type AutosaveEvent<T> =
  /** The document changed and has unsaved edits. */
  | { readonly type: "edit"; readonly snapshot: T }
  /** The quiet period ended, or a caller asked for durability now: write what is scheduled. */
  | { readonly type: "flush" }
  /** The document has nothing unsaved any more (saved, or undone back to the saved state). */
  | { readonly type: "discard" };

/** The single transition function of the autosave. Events that change nothing return `state`. */
export function nextAutosave<T>(
  state: AutosaveState<T>,
  event: AutosaveEvent<T>,
): AutosaveState<T> {
  switch (event.type) {
    case "edit":
      return { kind: "scheduled", snapshot: event.snapshot, stored: state.stored };
    case "flush":
      return state.kind === "scheduled" ? { kind: "idle", stored: true } : state;
    case "discard":
      return state.kind === "idle" && !state.stored ? state : { kind: "idle", stored: false };
  }
}

/**
 * Debounced autosave: `schedule` records the latest snapshot and writes it after `delayMs` of
 * quiet. Writes (and removals) never overlap. `flush` writes any scheduled snapshot now and
 * resolves once every write so far has finished, so callers (and tests) can await durability
 * instead of guessing with a timer.
 */
export class Autosaver<T> {
  private state: AutosaveState<T> = { kind: "idle", stored: false };
  private timer: ReturnType<typeof setTimeout> | null = null;
  private writing: Promise<void> = Promise.resolve();
  private readonly write: (s: T) => Promise<void>;
  private readonly delayMs: number;
  private readonly onError: (err: unknown) => void;

  constructor(options: {
    write: (s: T) => Promise<void>;
    delayMs: number;
    onError: (err: unknown) => void;
    /** Runs once before any write, e.g. tidying what an earlier, killed process left. */
    prepare?: () => Promise<void>;
  }) {
    this.write = options.write;
    this.delayMs = options.delayMs;
    this.onError = options.onError;
    if (options.prepare) this.enqueue(options.prepare);
  }

  schedule(snapshot: T): void {
    this.state = nextAutosave(this.state, { type: "edit", snapshot });
    this.restartTimer(true);
  }

  /** Drops any scheduled snapshot (after an explicit save, which removes the copy itself). */
  async cancel(): Promise<void> {
    this.state = nextAutosave(this.state, { type: "discard" });
    this.restartTimer(false);
    await this.writing;
  }

  /**
   * The document is back to its saved state: drops any scheduled snapshot and, when a copy was
   * written, removes it with `remove` once writes in flight have finished.
   */
  discard(remove: () => Promise<void>): Promise<void> {
    const before = this.state;
    this.state = nextAutosave(before, { type: "discard" });
    this.restartTimer(false);
    if (before.stored) this.enqueue(remove);
    return this.writing;
  }

  async flush(): Promise<void> {
    const before = this.state;
    this.state = nextAutosave(before, { type: "flush" });
    this.restartTimer(false);
    if (before.kind === "scheduled") {
      const { snapshot } = before;
      this.enqueue(() => this.write(snapshot));
    }
    await this.writing;
  }

  private enqueue(task: () => Promise<void>): void {
    this.writing = this.writing.then(task).catch(this.onError);
  }

  private restartTimer(start: boolean): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = start
      ? setTimeout(() => {
          void this.flush();
        }, this.delayMs)
      : null;
  }
}
