/**
 * Processes the browser scans start: a Vite dev server without HMR and a Torvel server on a
 * scratch copy of a sample. Shared by the conformance scan and the layout-shift scan.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const REPO = here("../../../../");
const WEB = here("../../");

export async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
    srv.on("error", reject);
  });
}

/** Spawns `cmd` and resolves with the first stdout match of `ready`. */
export function spawnUntil(
  cmd: string,
  args: string[],
  options: { cwd: string; env?: NodeJS.ProcessEnv },
  ready: RegExp,
) {
  const child = spawn(cmd, args, {
    cwd: options.cwd,
    env: { ...process.env, ...options.env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let buf = "";
  const match = new Promise<RegExpExecArray>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`${cmd} not ready in 60 s:\n${buf.slice(-2000)}`)),
      60_000,
    );
    const onData = (d: Buffer) => {
      buf += d.toString();
      const m = ready.exec(buf);
      if (m) {
        clearTimeout(timer);
        resolve(m);
      }
    };
    child.stdout?.on("data", onData);
    child.stderr?.on("data", onData);
    child.on("exit", (code) => reject(new Error(`${cmd} exited (${code}):\n${buf.slice(-2000)}`)));
  });
  return { child, match, tail: () => buf.slice(-1500) };
}

export const stop = async (child: ChildProcess | null) => {
  if (!child || child.exitCode !== null) return;
  child.kill("SIGTERM");
  await new Promise((r) => child.once("exit", r));
};

/** The Vite dev server for the scans (app config without HMR) on a free port. */
export async function startVite() {
  const port = await freePort();
  const v = spawnUntil(
    join(WEB, "node_modules/.bin/vite"),
    [
      "--config",
      here("./vite.config.ts"),
      "--host",
      "127.0.0.1",
      "--port",
      String(port),
      "--strictPort",
      "--bypass-lock",
    ],
    { cwd: WEB },
    /Local:\s+(http:\/\/127\.0\.0\.1:\d+)/,
  );
  const base = (await v.match)[1] ?? `http://127.0.0.1:${port}`;
  return { child: v.child, base, tail: v.tail };
}

export interface Server {
  readonly port: number;
  readonly token: string;
}

const sampleJson = (path: string): unknown =>
  JSON.parse(readFileSync(join(REPO, "packages/fixtures/samples", path), "utf8"));

/**
 * A Torvel server on a scratch copy of the production-line sample (samples refuse saves). With
 * `dynamics`, the copy also holds the segregation statechart (its conditions in the stored
 * comparison form) and the Bass adoption stock-and-flow model, so their editors have content.
 */
export async function startScratchServer(
  origin: string,
  { dynamics = false }: { dynamics?: boolean } = {},
): Promise<{ server: Server; child: ChildProcess; dir: string }> {
  const dir = mkdtempSync(join(tmpdir(), "torvel-scan-server-"));
  const project = join(dir, "production-line");
  cpSync(join(REPO, "packages/fixtures/samples/production-line"), project, { recursive: true });
  if (dynamics) {
    const doc = {
      schemaVersion: 1,
      model: {
        sd: sampleJson("bass-adoption/sd.json"),
        abm: sampleJson("segregation/abm.json"),
        couplings: [],
      },
    };
    writeFileSync(join(project, "dynamics.json"), `${JSON.stringify(doc, null, 2)}\n`);
  }
  const { child, match } = spawnUntil(
    process.execPath,
    [
      join(REPO, "apps/server/bin/torvel-server.js"),
      "--project",
      project,
      "--root",
      dir,
      "--allow-origin",
      origin,
    ],
    { cwd: dir, env: { TORVEL_DATA_DIR: join(dir, "data") } },
    /(\{"port":\d+,"token":"[^"]+"\})/,
  );
  const m = await match;
  const server = JSON.parse(m[1] ?? "{}") as Server;
  return { server, child, dir };
}
