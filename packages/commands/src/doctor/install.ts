import { constants } from "node:fs";
import { access, open, readdir, readFile, realpath } from "node:fs/promises";
import { delimiter, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { type Finding, fail, ok, warn } from "./report.ts";

/** This checkout: the folder with the workspace package.json, four levels above this file. */
const INSTALL_ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
/** The CLI entry `torvel mcp setup` points clients at. */
export const CLI_BIN = join(INSTALL_ROOT, "apps", "cli", "bin", "torvel.js");

const Manifest = z.object({ engines: z.object({ node: z.string() }) });

export async function checkNode(version: string): Promise<Finding> {
  const text = await readFile(join(INSTALL_ROOT, "package.json"), "utf8").catch(() => null);
  const engines = text === null ? null : Manifest.safeParse(JSON.parse(text));
  const range = engines?.success ? engines.data.engines.node : null;
  const min = range === null ? null : /^>=\s*(\d+)/.exec(range)?.[1];
  if (range === null || min === undefined || min === null) {
    return warn(
      `Node ${version}; cannot read the required range from package.json`,
      "Use Node 24 or later.",
    );
  }
  const major = Number(version.split(".")[0]);
  return major >= Number(min)
    ? ok(`Node ${version} meets ${range}`)
    : fail(
        `Node ${version} is older than ${range}`,
        `Install Node ${min} or later (nodejs.org, or nvm install ${min}).`,
      );
}

const exists = (path: string) =>
  access(path, constants.F_OK).then(
    () => true,
    () => false,
  );
const real = (path: string) => realpath(path).catch(() => null);

/** The first `name` on PATH, or null. */
async function onPath(name: string, env: Readonly<Record<string, string | undefined>>) {
  const exts = process.platform === "win32" ? ["", ".cmd", ".exe"] : [""];
  for (const dir of (env.PATH ?? "").split(delimiter).filter(Boolean)) {
    for (const ext of exts) {
      const candidate = join(dir, `${name}${ext}`);
      if (await exists(candidate)) return candidate;
    }
  }
  return null;
}

/** Whether a program path runs this install: it is the entry, links to it, or is a shim naming it. */
export async function runsThisInstall(program: string): Promise<boolean> {
  const [target, bin] = await Promise.all([real(program), real(CLI_BIN)]);
  if (target === null || bin === null) return false;
  if (target === bin) return true;
  const head = await open(target, "r")
    .then(async (f) => {
      const { buffer, bytesRead } = await f.read(Buffer.alloc(4096), 0, 4096, 0);
      await f.close();
      return buffer.subarray(0, bytesRead).toString("utf8");
    })
    .catch(() => "");
  return (
    head.includes(join("apps", "cli", "bin", "torvel.js")) &&
    head.includes(INSTALL_ROOT.replace(/[\\/]$/, ""))
  );
}

/** A program as a client config names it: a path, or a bare name looked up on PATH. */
export async function resolveProgram(
  program: string,
  env: Readonly<Record<string, string | undefined>>,
): Promise<string | null> {
  if (isAbsolute(program)) return program;
  if (/[\\/]/.test(program)) return null;
  return onPath(program, env);
}

export async function checkCli(
  env: Readonly<Record<string, string | undefined>>,
): Promise<Finding> {
  if (!(await exists(CLI_BIN))) {
    return fail(
      `The CLI entry ${CLI_BIN} is missing`,
      "Reinstall Torvel, or run pnpm install in the checkout.",
    );
  }
  const found = await onPath("torvel", env);
  if (found === null) {
    return warn(
      "torvel is not on PATH (agent clients still start it by the full path mcp setup writes)",
      "Run pnpm link --global in apps/cli to call torvel from any shell.",
    );
  }
  return (await runsThisInstall(found))
    ? ok(`torvel on PATH (${found}) runs this install`)
    : warn(
        `torvel on PATH (${found}) is another install, not ${CLI_BIN}`,
        "Remove the other install, or run pnpm link --global in this checkout's apps/cli.",
      );
}

export async function checkProjectDir(dir: string, isProject: boolean): Promise<Finding> {
  const what = isProject
    ? `Project folder ${dir}`
    : `No project is open; the working folder ${dir}`;
  try {
    await access(dir, constants.R_OK | constants.W_OK);
    return ok(`${what} is readable and writable`);
  } catch {
    return fail(
      `${what} is not readable and writable`,
      "Fix the folder's permissions, or save the project somewhere you own (project.save with a path).",
    );
  }
}

/** The optional 3D mesh pack: GLB files in the web app's sources or its build. */
export async function checkMeshPack(): Promise<Finding> {
  const dirs = [
    join(INSTALL_ROOT, "apps", "web", "src", "workspace", "three", "assets"),
    join(INSTALL_ROOT, "apps", "web", "dist", "assets"),
  ];
  for (const dir of dirs) {
    const glb = (await readdir(dir).catch(() => [])).filter((f) => f.endsWith(".glb"));
    if (glb.length > 0) return ok(`Mesh pack present: ${glb.length} meshes in ${dir}`);
  }
  return warn(
    "The optional 3D mesh pack is not installed; the 3D view draws parametric shapes instead",
    "Run pnpm gen:mesh-pack (needs Blender), or ignore this: it only changes how totes, pallets and forklifts look.",
  );
}
