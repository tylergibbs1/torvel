import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

/** Set by bundlers (esbuild `define`) to the commit the build was made from. */
declare const __TORVEL_COMMIT__: string | undefined;

/** The release version every Torvel surface (GUI, CLI, MCP, server) reports. */
export const VERSION = "0.1.0";

/**
 * The commit this code was built from: injected at bundle time, read from git
 * when running from a source checkout, otherwise "unknown".
 */
function resolveCommit(): string {
  if (typeof __TORVEL_COMMIT__ === "string" && __TORVEL_COMMIT__ !== "") {
    return __TORVEL_COMMIT__;
  }
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: fileURLToPath(new URL(".", import.meta.url)),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "unknown";
  }
}

let commit: string | null = null;

/** Commit hash of this build, computed once. */
export function buildCommit(): string {
  commit ??= resolveCommit();
  return commit;
}

/** For bundlers: the `define` entry that bakes the current commit into a build. */
export function commitDefine(): Record<string, string> {
  return { __TORVEL_COMMIT__: JSON.stringify(resolveCommit()) };
}
