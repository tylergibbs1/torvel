import { realpathSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { UnbuiltError } from "@unbuilt/contracts";
import type { Actor } from "./actor.ts";

/**
 * Resolves a user-supplied filesystem path. Agents (MCP actors) may only touch
 * paths inside the session's approved roots; GUI and CLI users may use any path.
 */
export function resolveUserPath(actor: Actor, path: string, roots: readonly string[]): string {
  if (path.includes("\0")) throw new UnbuiltError("unsafe_path", "Paths may not contain NUL");
  const absolute = resolve(path);
  if (actor.kind !== "mcp") return absolute;
  const real = realNearest(absolute);
  const inside = roots.some((root) => {
    const rel = relative(realNearest(resolve(root)), real);
    return rel === "" || (!rel.startsWith(`..${sep}`) && rel !== ".." && !isAbsolute(rel));
  });
  if (!inside) {
    throw new UnbuiltError(
      "unsafe_path",
      `${absolute} is outside the folders this agent may use (${roots.join(", ") || "none"})`,
    );
  }
  return absolute;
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
