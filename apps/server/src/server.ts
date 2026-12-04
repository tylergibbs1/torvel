import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { type Actor, actorLabel, type Session, VERSION } from "@torvel/commands";
import {
  type ErrorInfo,
  RequestEnvelope,
  type ResponseEnvelope,
  type ServerFrame,
  WS_PROTOCOL,
} from "@torvel/contracts";
import { type WebSocket, WebSocketServer } from "ws";
import { newToken, originAllowed, presentedToken, tokenMatches } from "./auth.ts";
import { PushChannel } from "./push.ts";
import { serveStatic } from "./static.ts";

export interface ServerOptions {
  readonly session: Session;
  /** The GUI session token (full access). Default: a fresh random token. Agents use agent tokens. */
  readonly token?: string;
  /** Default 0: a random free port. Always bound to 127.0.0.1. */
  readonly port?: number;
  /** Extra browser origins allowed (e.g. the Vite dev server). The server's own origin is always allowed. */
  readonly allowedOrigins?: readonly string[];
  /** Built web app to serve at `/`, or null. */
  readonly staticDir?: string | null;
  readonly pushHz?: number;
}

export interface RunningServer {
  readonly port: number;
  readonly token: string;
  readonly url: string;
  close(): Promise<void>;
}

const MAX_BODY_BYTES = 4 * 1024 * 1024;
const HOST = "127.0.0.1";

const failure = (id: ResponseEnvelope["id"], error: ErrorInfo): ResponseEnvelope => ({
  id,
  ok: false,
  error,
});

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY_BYTES) throw new Error("too_large");
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * Parses one envelope and runs it as `actor`, the identity of the credential
 * the request came with. An envelope may name its actor only to confirm it;
 * any other claim is refused. Never throws.
 */
async function handleEnvelope(
  session: Session,
  raw: unknown,
  actor: Actor,
): Promise<ResponseEnvelope> {
  const env = RequestEnvelope.safeParse(raw);
  if (!env.success) {
    const id = (raw as { id?: unknown } | null)?.id;
    return failure(typeof id === "string" || typeof id === "number" ? id : null, {
      code: "invalid_input",
      message: `Bad envelope: ${env.error.issues[0]?.message ?? "expected {id, command, input}"}`,
    });
  }
  const claimed = env.data.actor;
  if (claimed !== undefined && claimed !== actorLabel(actor)) {
    return failure(env.data.id, {
      code: "permission_denied",
      message: `This credential acts as ${actorLabel(actor)}, not ${JSON.stringify(claimed)}. Identity comes from the token; drop the actor field or use the matching token.`,
    });
  }
  const result = await session.dispatch(env.data.command, env.data.input, actor, {
    presenceProof: env.data.presence ?? null,
  });
  return result.ok
    ? { id: env.data.id, ok: true, output: result.output }
    : failure(env.data.id, result.error);
}

/** Local HTTP + WebSocket server for one session, bound to loopback with a bearer token. */
export async function startServer(options: ServerOptions): Promise<RunningServer> {
  const { session } = options;
  const token = options.token ?? newToken();
  const origins = new Set(options.allowedOrigins ?? []);
  const http = createServer((req, res) => {
    void route(req, res);
  });
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_BODY_BYTES,
    handleProtocols: (protocols) => (protocols.has(WS_PROTOCOL) ? WS_PROTOCOL : false),
  });

  /** The actor a request's credential stands for: the GUI token or an agent token. */
  const authenticate = (
    req: IncomingMessage,
  ): { ok: true; actor: Actor } | { ok: false; error: ErrorInfo } => {
    if (!originAllowed(req, origins)) {
      return { ok: false, error: { code: "unauthorized", message: "Origin not allowed" } };
    }
    const presented = presentedToken(req);
    if (tokenMatches(token, presented)) return { ok: true, actor: { kind: "gui" } };
    const agent = presented === null ? null : session.agentTokens.resolve(presented);
    if (agent) return { ok: true, actor: agent.actor };
    return {
      ok: false,
      error: { code: "unauthorized", message: "Missing or invalid bearer token" },
    };
  };

  async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const path = (req.url ?? "/").split("?")[0];
    // Unauthenticated on purpose: `torvel doctor` checks the version before it has a token.
    if (req.method === "GET" && path === "/health")
      return json(res, 200, { ok: true, version: VERSION });
    if (path === "/rpc") {
      const auth = authenticate(req);
      if (!auth.ok) {
        return json(res, originAllowed(req, origins) ? 401 : 403, failure(null, auth.error));
      }
      if (req.method !== "POST")
        return json(res, 405, failure(null, { code: "invalid_input", message: "POST only" }));
      let raw: unknown;
      try {
        raw = JSON.parse(await readBody(req));
      } catch (err) {
        const tooLarge = err instanceof Error && err.message === "too_large";
        return json(
          res,
          tooLarge ? 413 : 400,
          failure(null, {
            code: tooLarge ? "too_large" : "invalid_input",
            message: tooLarge ? "Request body too large" : "Body is not JSON",
          }),
        );
      }
      return json(res, 200, await handleEnvelope(session, raw, auth.actor));
    }
    if (req.method === "GET" && options.staticDir) {
      if (!originAllowed(req, origins))
        return json(
          res,
          403,
          failure(null, { code: "unauthorized", message: "Origin not allowed" }),
        );
      return serveStatic(options.staticDir, path ?? "/", res);
    }
    json(res, 404, failure(null, { code: "not_found", message: "Not found" }));
  }

  // The WebSocket (event push) is the GUI's channel: only the GUI token opens it.
  http.on("upgrade", (req, socket, head) => {
    const refuse = (status: string) => {
      socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
    };
    if ((req.url ?? "").split("?")[0] !== "/ws") {
      refuse("404 Not Found");
      return;
    }
    const auth = authenticate(req);
    if (!auth.ok || auth.actor.kind !== "gui") {
      refuse("401 Unauthorized");
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => connect(ws, auth.actor));
  });

  function connect(ws: WebSocket, actor: Actor): void {
    const channel = new PushChannel(ws, {
      hz: options.pushHz ?? 30,
      maxBufferedBytes: 8 * 1024 * 1024,
      history: (jobId, fromMs) => session.playbackHistory(jobId, { fromMs }),
    });
    const off = session.events.on((e) => channel.push(e));
    // A GUI window renders the view for agents' view.capture while it is connected.
    const detach = session.views.attach();
    ws.on("message", (data) => {
      let raw: unknown;
      try {
        raw = JSON.parse(data.toString());
      } catch {
        const frame: ServerFrame = {
          type: "response",
          response: failure(null, { code: "invalid_input", message: "Frame is not JSON" }),
        };
        ws.send(JSON.stringify(frame));
        return;
      }
      void handleEnvelope(session, raw, actor).then((response) => {
        if (ws.readyState === ws.OPEN)
          ws.send(JSON.stringify({ type: "response", response } satisfies ServerFrame));
      });
    });
    ws.on("close", () => {
      detach();
      off();
      channel.close();
    });
  }

  // Allow the server's own origin once the port is known.
  await new Promise<void>((resolve, reject) => {
    http.once("error", reject);
    http.listen(options.port ?? 0, HOST, () => resolve());
  });
  const port = (http.address() as AddressInfo).port;
  origins.add(`http://${HOST}:${port}`);
  origins.add(`http://localhost:${port}`);

  return {
    port,
    token,
    url: `http://${HOST}:${port}`,
    close: async () => {
      for (const ws of wss.clients) ws.terminate();
      wss.close();
      await new Promise<void>((resolve) => http.close(() => resolve()));
    },
  };
}
