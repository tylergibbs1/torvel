import { constants } from "node:fs";
import { access, open, readdir, readFile, realpath } from "node:fs/promises";
import { delimiter, isAbsolute, join } from "node:path";
import { isSea } from "node:sea";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { type Finding, fail, ok, warn } from "./report.ts";

/**
 * How this Torvel runs: from a source checkout, where `node` starts the CLI entry script, or
 * as the single-file executable (apps/cli/scripts/build-binary.ts), which is its own program.
 */
export type Install =
  | {
      readonly kind: "checkout";
      /** The folder with the workspace package.json. */
      readonly root: string;
      /** The CLI entry script. */
      readonly entry: string;
    }
  | { readonly kind: "executable"; readonly path: string };

const checkoutRoot = () => fileURLToPath(new URL("../../../../", import.meta.url));

export const INSTALL: Install = isSea()
  ? { kind: "executable", path: process.execPath }
  : {
      kind: "checkout",
      root: checkoutRoot(),
      entry: join(checkoutRoot(), "apps", "cli", "bin", "torvel.js"),
    };

/** What an agent client runs to start this install: the program and the arguments before `mcp`. */
export function installCommand(): { readonly command: string; readonly args: readonly string[] } {
  return INSTALL.kind === "executable"
    ? { command: INSTALL.path, args: [] }
    : { command: process.execPath, args: [INSTALL.entry] };
}

/** The file that is this install, for messages. */
export const installFile = (): string =>
  INSTALL.kind === "executable" ? INSTALL.path : INSTALL.entry;

const Manifest = z.object({ engines: z.object({ node: z.string() }) });

export async function checkNode(version: string): Promise<Finding> {
  if (INSTALL.kind === "executable") return ok(`Node ${version}, built into ${INSTALL.path}`);
  const text = await readFile(join(INSTALL.root, "package.json"), "utf8").catch(() => null);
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
  const [target, bin] = await Promise.all([real(program), real(installFile())]);
  if (target === null || bin === null) return false;
  if (target === bin) return true;
  if (INSTALL.kind === "executable") return false;
  const head = await open(target, "r")
    .then(async (f) => {
      const { buffer, bytesRead } = await f.read(Buffer.alloc(4096), 0, 4096, 0);
      await f.close();
      return buffer.subarray(0, bytesRead).toString("utf8");
    })
    .catch(() => "");
  return (
    head.includes(join("apps", "cli", "bin", "torvel.js")) &&
    head.includes(INSTALL.root.replace(/[\\/]$/, ""))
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
  if (!(await exists(installFile()))) {
    return fail(
      `The CLI entry ${installFile()} is missing`,
      "Reinstall Torvel, or run pnpm install in the checkout.",
    );
  }
  const found = await onPath("torvel", env);
  if (found === null) {
    return warn(
      "torvel is not on PATH (agent clients still start it by the full path mcp setup writes)",
      INSTALL.kind === "executable"
        ? `Put ${INSTALL.path} in a folder on PATH to call torvel from any shell.`
        : "Run pnpm link --global in apps/cli to call torvel from any shell.",
    );
  }
  return (await runsThisInstall(found))
    ? ok(`torvel on PATH (${found}) runs this install`)
    : warn(
        `torvel on PATH (${found}) is another install, not ${installFile()}`,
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
  if (INSTALL.kind === "executable") {
    return ok("The single-file CLI has no 3D view, so it needs no mesh pack");
  }
  const dirs = [
    join(INSTALL.root, "apps", "web", "src", "workspace", "three", "assets"),
    join(INSTALL.root, "apps", "web", "dist", "assets"),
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
