// Adapted from t3code scripts/lib/cli-test-files.ts (MIT, see THIRD-PARTY-NOTICES.md).
import { stat } from "node:fs/promises";
import { relative, resolve } from "node:path";

const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/;
const REPO_ROOT = resolve(import.meta.dirname, "../..");

/**
 * Repo-relative paths of the test files a `vitest run` command line names, or undefined unless
 * every filter is an existing test file. The root config uses it to set up only the projects that
 * own those files; undefined keeps every project.
 */
export async function cliTestFiles(
  argv: readonly string[] = process.argv,
  cwd: string = process.cwd(),
): Promise<string[] | undefined> {
  const vitest = argv.findIndex((arg) => /[\\/]vitest(\.m?js)?$/.test(arg));
  if (vitest === -1 || argv[vitest + 1] !== "run") return undefined;
  // Loaded only for test runs so dev servers and builds skip it.
  const { parseCLI } = await import("vitest/node");
  const { filter, options } = parseCLI(["vitest", ...argv.slice(vitest + 1)]);
  if (options.root !== undefined || filter.length === 0) return undefined;
  const files: string[] = [];
  for (const arg of filter) {
    const file = resolve(cwd, arg.replace(/:\d+$/, ""));
    if (!TEST_FILE.test(file)) return undefined;
    const info = await stat(file).catch(() => undefined);
    if (!info?.isFile()) return undefined;
    files.push(relative(REPO_ROOT, file).replaceAll("\\", "/"));
  }
  return files;
}
