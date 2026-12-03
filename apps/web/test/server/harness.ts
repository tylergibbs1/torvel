import { createSession, type Session } from "@unbuilt/commands";
import { type RunningServer, startServer } from "@unbuilt/server";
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
    stop: () => server.close(),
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
