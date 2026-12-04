import { type ChildProcess, spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { ServerReady } from "@torvel/contracts";

export interface ServerProcess {
  readonly url: string;
  readonly port: number;
  readonly token: string;
  /** Resolves with the exit code when the server exits for any reason. */
  readonly exited: Promise<number | null>;
  /** SIGTERM, then SIGKILL if it has not exited after `graceMs`. */
  stop(graceMs?: number): Promise<void>;
}

export interface SpawnServerOptions {
  readonly command: string;
  readonly args: readonly string[];
  readonly env?: NodeJS.ProcessEnv;
  readonly readyTimeoutMs?: number;
  /**
   * Secret written to the child's stdin as one line, then stdin is closed
   * (the presence key: unlike argv or env, other processes cannot read it).
   */
  readonly stdinSecret?: string;
  /** Where the server's stderr goes. Default: this process's stderr. */
  readonly log?: (line: string) => void;
}

/**
 * Starts apps/server as a child process and waits for its ready line
 * (`{"port":…,"token":…}` on stdout), parsed with the contract schema.
 */
export function spawnServer(options: SpawnServerOptions): Promise<ServerProcess> {
  const child = spawn(options.command, [...options.args], {
    env: options.env ?? process.env,
    stdio: ["pipe", "pipe", "pipe"],
  });
  // Empty stdin unless there is a secret; the server reads it only when told to.
  child.stdin.end(options.stdinSecret === undefined ? "" : `${options.stdinSecret}\n`);
  const log = options.log ?? ((line: string) => process.stderr.write(`[server] ${line}\n`));
  const stderr: string[] = [];
  createInterface({ input: child.stderr }).on("line", (line) => {
    stderr.push(line);
    if (stderr.length > 50) stderr.shift();
    log(line);
  });
  const exited = new Promise<number | null>((resolve) =>
    child.once("exit", (code) => resolve(code)),
  );

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`The server did not start within ${options.readyTimeoutMs ?? 20_000} ms`));
    }, options.readyTimeoutMs ?? 20_000);
    const lines = createInterface({ input: child.stdout });
    lines.once("line", (line) => {
      clearTimeout(timer);
      let ready: ServerReady;
      try {
        ready = ServerReady.parse(JSON.parse(line));
      } catch {
        child.kill("SIGKILL");
        reject(new Error(`Unexpected first line from the server: ${line.slice(0, 200)}`));
        return;
      }
      resolve({
        url: `http://127.0.0.1:${ready.port}`,
        port: ready.port,
        token: ready.token,
        exited,
        stop: (graceMs = 3000) => stop(child, exited, graceMs),
      });
    });
    child.once("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    void exited.then((code) => {
      clearTimeout(timer);
      reject(new Error(`The server exited (${code}) before it was ready:\n${stderr.join("\n")}`));
    });
  });
}

async function stop(child: ChildProcess, exited: Promise<number | null>, graceMs: number) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill("SIGTERM");
  const timer = setTimeout(() => child.kill("SIGKILL"), graceMs);
  await exited;
  clearTimeout(timer);
}
