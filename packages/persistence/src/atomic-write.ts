import { randomBytes } from "node:crypto";
import { open, rename, rm } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { TorvelError } from "@torvel/contracts";

/** `.<name>.<12 hex>.tmp`: the sibling a write of `name` goes through before its rename. */
const TEMP_NAME = /^\.(.+)\.[0-9a-f]{12}\.tmp$/;

function tempNameFor(name: string): string {
  return `.${name}.${randomBytes(6).toString("hex")}.tmp`;
}

/** The file a temp left by `writeFilesAtomic` was going to replace, or null for any other name. */
export function tempTarget(fileName: string): string | null {
  return TEMP_NAME.exec(fileName)?.[1] ?? null;
}

export interface FileContent {
  /** File name inside the target directory (no separators). */
  readonly name: string;
  readonly data: string | Uint8Array;
}

/**
 * Replaces files in one directory so readers see either the old or the new
 * version of each, never a partial one: write sibling temp files and fsync
 * them, rename each over its target (in order), then fsync the directory once
 * so the renames survive a crash. Batching matters: on macOS every fsync is a
 * full device flush (F_FULLFSYNC), so a save costs files + 1 flushes.
 */
export async function writeFilesAtomic(dir: string, files: readonly FileContent[]): Promise<void> {
  const temps = files.map((f) => ({
    ...f,
    temp: join(dir, tempNameFor(f.name)),
  }));
  try {
    await Promise.all(
      temps.map(async (f) => {
        const handle = await open(f.temp, "wx", 0o644);
        try {
          await handle.writeFile(f.data);
          await handle.sync();
        } finally {
          await handle.close();
        }
      }),
    );
    for (const f of temps) await rename(f.temp, join(dir, f.name));
    await syncDirectory(dir);
  } catch (err) {
    await Promise.all(temps.map((f) => rm(f.temp, { force: true })));
    throw ioError(`Could not write ${files.map((f) => join(dir, f.name)).join(", ")}`, err);
  }
}

/** `writeFilesAtomic` for a single file given by path. */
export function writeFileAtomic(path: string, data: string | Uint8Array): Promise<void> {
  return writeFilesAtomic(dirname(path), [{ name: basename(path), data }]);
}

async function syncDirectory(dir: string): Promise<void> {
  // Directory fsync is unsupported on Windows; the rename is still atomic there.
  if (process.platform === "win32") return;
  const handle = await open(dir, "r");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

export function ioError(message: string, cause: unknown): TorvelError {
  if (cause instanceof TorvelError) return cause;
  const detail = cause instanceof Error ? cause.message : String(cause);
  return new TorvelError("io_error", `${message}: ${detail}`);
}
