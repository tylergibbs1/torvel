import { copyFile, lstat, mkdir, readdir, readFile, realpath, stat } from "node:fs/promises";
import { dirname, extname, join, relative, sep } from "node:path";
import { TorvelError } from "@torvel/contracts";
import { z } from "zod";
import { ioError, writeFileAtomic } from "./atomic-write.ts";
import { isNotFound } from "./json-file.ts";
import { ASSETS_DIR } from "./project-dir.ts";

const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
export const ASSET_EXTENSIONS = [
  ".glb",
  ".gltf",
  ".bin",
  ".ktx2",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".pdf",
  ".csv",
  ".json",
] as const;
export const MAX_ASSET_BYTES = 256 * 1024 * 1024;

/**
 * A path relative to the project's `assets/` folder: forward-slash segments of
 * letters, digits, `.`, `_`, `-`, none starting with a dot (so no `..`, no
 * hidden files), with an allowed extension. Parsing is the only way to get one.
 */
export const AssetPath = z
  .string()
  .max(512)
  .refine((p) => {
    const segments = p.split("/");
    return segments.length <= 8 && segments.every((s) => SEGMENT.test(s));
  }, "Asset paths are relative, use '/' separators, and segments may not start with '.'")
  .refine(
    (p) => (ASSET_EXTENSIONS as readonly string[]).includes(extname(p).toLowerCase()),
    `Asset files must have one of the extensions ${ASSET_EXTENSIONS.join(", ")}`,
  )
  .brand<"AssetPath">();
export type AssetPath = z.infer<typeof AssetPath>;

export function parseAssetPath(input: string): AssetPath {
  const r = AssetPath.safeParse(input);
  if (!r.success) {
    throw new TorvelError(
      "unsafe_path",
      `Rejected asset path ${JSON.stringify(input)}: ${r.error.issues[0]?.message ?? "invalid"}`,
    );
  }
  return r.data;
}

/** Absolute location of an asset, verified (through symlinks) to stay inside `assets/`. */
export async function resolveAsset(projectDir: string, asset: AssetPath): Promise<string> {
  const root = join(projectDir, ASSETS_DIR);
  const target = join(root, ...asset.split("/"));
  await mkdir(root, { recursive: true });
  const realRoot = await realpath(root);
  const realParent = await realExistingAncestor(dirname(target));
  if (!isInside(realRoot, realParent)) {
    throw new TorvelError("unsafe_path", `Asset ${asset} resolves outside the assets folder`);
  }
  try {
    const realTarget = await realpath(target);
    if (!isInside(realRoot, realTarget)) {
      throw new TorvelError("unsafe_path", `Asset ${asset} links outside the assets folder`);
    }
  } catch (err) {
    if (!isNotFound(err)) throw err;
  }
  return target;
}

export async function importAsset(
  projectDir: string,
  sourceFile: string,
  asset: AssetPath,
  maxBytes = MAX_ASSET_BYTES,
): Promise<{ readonly asset: AssetPath; readonly bytes: number }> {
  const info = await stat(sourceFile).catch((err: unknown) => {
    throw isNotFound(err)
      ? new TorvelError("not_found", `No file at ${sourceFile}`)
      : ioError(`Could not read ${sourceFile}`, err);
  });
  if (!info.isFile()) throw new TorvelError("invalid_input", `${sourceFile} is not a file`);
  if (info.size > maxBytes) {
    throw new TorvelError("too_large", `${sourceFile} is ${info.size} bytes; limit ${maxBytes}`);
  }
  const target = await resolveAsset(projectDir, asset);
  await mkdir(dirname(target), { recursive: true });
  await copyFile(sourceFile, target).catch((err: unknown) => {
    throw ioError(`Could not copy ${sourceFile}`, err);
  });
  return { asset, bytes: info.size };
}

/** Writes `bytes` as an asset (atomically), replacing a file already there. */
export async function writeAsset(
  projectDir: string,
  asset: AssetPath,
  bytes: Uint8Array,
  maxBytes = MAX_ASSET_BYTES,
): Promise<{ readonly asset: AssetPath; readonly bytes: number }> {
  if (bytes.byteLength > maxBytes) {
    throw new TorvelError("too_large", `${asset} is ${bytes.byteLength} bytes; limit ${maxBytes}`);
  }
  const target = await resolveAsset(projectDir, asset);
  await mkdir(dirname(target), { recursive: true });
  await writeFileAtomic(target, bytes);
  return { asset, bytes: bytes.byteLength };
}

export async function readAsset(projectDir: string, asset: AssetPath): Promise<Buffer> {
  const target = await resolveAsset(projectDir, asset);
  return readFile(target).catch((err: unknown) => {
    throw isNotFound(err)
      ? new TorvelError("not_found", `No asset ${asset}`)
      : ioError(`Could not read asset ${asset}`, err);
  });
}

/** Regular files under `assets/` (symlinks and hidden files skipped), sorted. */
export async function listAssets(projectDir: string): Promise<AssetPath[]> {
  const root = join(projectDir, ASSETS_DIR);
  const out: AssetPath[] = [];
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > 8) return;
    const entries = await readdir(dir, { withFileTypes: true }).catch((err: unknown) => {
      if (isNotFound(err)) return [];
      throw ioError(`Could not list ${dir}`, err);
    });
    for (const e of entries) {
      const full = join(dir, e.name);
      if (e.isDirectory()) await walk(full, depth + 1);
      else if (e.isFile()) {
        const rel = relative(root, full).split(sep).join("/");
        const parsed = AssetPath.safeParse(rel);
        if (parsed.success) out.push(parsed.data);
      }
    }
  };
  await walk(root, 0);
  return out.sort();
}

async function realExistingAncestor(path: string): Promise<string> {
  let current = path;
  for (;;) {
    try {
      await lstat(current);
      return await realpath(current);
    } catch (err) {
      if (!isNotFound(err)) throw err;
      const parent = dirname(current);
      if (parent === current) return current;
      current = parent;
    }
  }
}

function isInside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === "" || (!rel.startsWith("..") && !rel.startsWith(sep) && rel !== "..");
}
