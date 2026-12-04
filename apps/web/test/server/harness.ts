import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSession, type Session } from "@torvel/commands";
import { type RunningServer, startServer } from "@torvel/server";
import { type ConnectionState, ServerClient } from "../../src/data/server/client.ts";

/** A real apps/server on a random loopback port, with its session. */
export interface TestServer {
  readonly server: RunningServer;
  readonly session: Session;
  readonly endpoint: { url: string; token: string };
  stop(): Promise<void>;
}

export async function startTestServer(
  options: { port?: number; token?: string; session?: Session } = {},
): Promise<TestServer> {
  const session = options.session ?? createSession();
  const server = await startServer({
    session,
    ...(options.port === undefined ? {} : { port: options.port }),
    ...(options.token === undefined ? {} : { token: options.token }),
    pushHz: 200,
  });
  return {
    server,
    session,
    endpoint: { url: server.url, token: server.token },
    // The session too, as apps/server's main does: its recovery copies and jobs settle before
    // a test removes the folders they write to.
    stop: async () => {
      await server.close();
      await session.dispose();
    },
  };
}

export function connect(endpoint: { url: string; token: string }): ServerClient {
  return new ServerClient(endpoint, { initialBackoffMs: 20, maxBackoffMs: 100 });
}

/** Resolves the next time the client reaches `state`. */
export function nextState(client: ServerClient, state: ConnectionState): Promise<void> {
  return new Promise((resolve) => {
    const off = client.onState((s) => {
      if (s === state) {
        off();
        resolve();
      }
    });
  });
}

/**
 * Scratch folders for a test file. Remove them in `afterEach` after stopping the server, never
 * inside the test: a session still writing a recovery copy into one made `rm` fail (ENOTEMPTY).
 */
export function scratchFolders() {
  const made: string[] = [];
  return {
    async make(prefix: string): Promise<string> {
      const dir = await mkdtemp(join(tmpdir(), prefix));
      made.push(dir);
      return dir;
    },
    async removeAll(): Promise<void> {
      for (const dir of made.splice(0)) await rm(dir, { recursive: true, force: true });
    },
  };
}
