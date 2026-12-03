import { readFile, stat } from "node:fs/promises";
import { UnbuiltError } from "@unbuilt/contracts";
import { ioError } from "./atomic-write.ts";

export const MAX_DOCUMENT_BYTES = 64 * 1024 * 1024;

/**
 * Reads an untrusted text file. Missing files resolve to `null`; oversized
 * files fail with a typed error naming the file.
 */
export async function readTextFile(
  path: string,
  maxBytes = MAX_DOCUMENT_BYTES,
): Promise<string | null> {
  let size: number;
  try {
    size = (await stat(path)).size;
  } catch (err) {
    if (isNotFound(err)) return null;
    throw ioError(`Could not read ${path}`, err);
  }
  if (size > maxBytes) {
    throw new UnbuiltError("too_large", `${path} is ${size} bytes; the limit is ${maxBytes}`);
  }
  try {
    return await readFile(path, "utf8");
  } catch (err) {
    throw ioError(`Could not read ${path}`, err);
  }
}

/** Parses JSON text read from `path`; unparsable text fails with `malformed_file`. */
export function parseJsonText(text: string, path: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new UnbuiltError("malformed_file", `${path} is not valid JSON: ${detail}`);
  }
}

/**
 * Reads and JSON-parses an untrusted file. Missing files resolve to `null`;
 * oversized or unparsable files fail with a typed error naming the file.
 */
export async function readJsonFile(
  path: string,
  maxBytes = MAX_DOCUMENT_BYTES,
): Promise<unknown | null> {
  const text = await readTextFile(path, maxBytes);
  return text === null ? null : parseJsonText(text, path);
}

export function isNotFound(err: unknown): boolean {
  return (err as { code?: unknown } | null)?.code === "ENOENT";
}
