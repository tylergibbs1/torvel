import { existsSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, parse, relative, resolve, sep } from "node:path";
import { TorvelError } from "@torvel/contracts";
import type { Actor } from "./actor.ts";

/**
 * Folders an agent (MCP actor) may read and write. `explicit`: folders the
 * user named (`--root`); everything inside is in reach. `implicit`: folders
 * the session chose (the open project, a scratch folder), where hidden files
 * (`.env`, `.git`) and `node_modules` stay out of reach. This guards against
 * accidents, not against a hostile local process (SECURITY.md).
 */
export interface FileRoots {
  readonly explicit: readonly string[];
  readonly implicit: readonly string[];
}

/** Path segments an implicit root never exposes. */
const deniedSegment = (segment: string) => segment.startsWith(".") || segment === "node_modules";

/** Where `real` sits below `root` (both real paths), or null when it is not inside. */
function below(root: string, real: string): string[] | null {
  const rel = relative(root, real);
  if (rel === "") return [];
  if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null;
  return rel.split(sep);
}

/**
 * Resolves a user-supplied filesystem path. Agents may only touch paths
 * inside their roots (symlinks resolved first); GUI and CLI users may use any path.
 */
export function resolveUserPath(actor: Actor, path: string, roots: FileRoots): string {
  if (path.includes("\0")) throw new TorvelError("unsafe_path", "Paths may not contain NUL");
  const absolute = resolve(path);
  if (actor.kind !== "mcp") return absolute;
  const real = realNearest(absolute);
  const allowed = (root: string, explicit: boolean) => {
    const segments = below(realNearest(resolve(root)), real);
    return segments !== null && (explicit || !segments.some(deniedSegment));
  };
  if (
    roots.explicit.some((r) => allowed(r, true)) ||
    roots.implicit.some((r) => allowed(r, false))
  ) {
    return absolute;
  }
  const all = [...roots.explicit, ...roots.implicit];
  const hidden = roots.implicit.some((r) => below(realNearest(resolve(r)), real) !== null);
  throw new TorvelError(
    "unsafe_path",
    hidden
      ? `${absolute} is a hidden file or inside node_modules, which agents may not use unless the user names the folder with --root`
      : `${absolute} is outside the folders this agent may use (${all.join(", ") || "none"})`,
  );
}

/**
 * Why `dir` cannot be an agent root, or null when it can: it must exist and
 * must not be the filesystem or a drive root, the home folder or a folder
 * that contains it.
 */
export function checkRoot(dir: string): string | null {
  const absolute = resolve(dir);
  if (!existsSync(absolute) || !statSync(absolute).isDirectory()) {
    return `${absolute} does not exist or is not a folder`;
  }
  const real = realpathSync(absolute);
  if (parse(real).root === real) return `${real} is a filesystem root`;
  const home = realNearest(homedir());
  if (real === home) return `${real} is the home folder`;
  if (below(real, home) !== null) return `${real} contains the home folder`;
  return null;
}

function realNearest(path: string): string {
  let current = path;
  const tail: string[] = [];
  for (;;) {
    try {
      return resolve(realpathSync(current), ...tail.reverse());
    } catch {
      const parent = dirname(current);
      if (parent === current) return path;
      tail.push(current.slice(parent.length + (parent.endsWith(sep) ? 0 : 1)));
      current = parent;
    }
  }
}
