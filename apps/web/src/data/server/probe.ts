import { WS_BEARER_PREFIX, WS_PROTOCOL } from "@torvel/contracts";
import { type ServerEndpoint, webSocketUrl } from "./client.ts";

/**
 * Why the server cannot be used, as far as a browser can tell. `silent`: something holds the
 * port but has not answered yet (a server still starting); the boot keeps waiting for it.
 */
export type ProbeResult = "ok" | "unauthorized" | "unreachable" | "silent";

export interface ProbeHost {
  readonly WebSocket: typeof WebSocket;
  readonly fetch: typeof fetch;
}

/**
 * Tells a refused token from a server that is not there. A browser hides why a WebSocket closed,
 * so a socket that closes before opening is followed by a plain `/health` request: if that gets
 * any answer the server is up and refused the token. `/health` is unauthenticated and answers
 * no CORS headers, so it is fetched opaque (`no-cors`): reachability is all it can say.
 */
export function probeServer(
  endpoint: ServerEndpoint,
  host: ProbeHost = globalThis,
  timeoutMs = 4000,
): Promise<ProbeResult> {
  return new Promise((resolve) => {
    let settled = false;
    const settle = (result: ProbeResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const socket = new host.WebSocket(webSocketUrl(endpoint.url), [
      WS_PROTOCOL,
      `${WS_BEARER_PREFIX}${endpoint.token}`,
    ]);
    const timer = setTimeout(() => {
      socket.close();
      settle("silent");
    }, timeoutMs);
    socket.onopen = () => {
      socket.close();
      settle("ok");
    };
    socket.onclose = () => {
      if (settled) return;
      host.fetch(new URL("/health", endpoint.url), { mode: "no-cors", cache: "no-store" }).then(
        () => settle("unauthorized"),
        () => settle("unreachable"),
      );
    };
  });
}
