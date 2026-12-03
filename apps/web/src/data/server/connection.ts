import { z } from "zod";
import type { ServerEndpoint } from "./client.ts";

const LOOPBACK = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/;

const Endpoint = z
  .object({
    url: z.string().regex(LOOPBACK, "only a loopback http server is accepted"),
    token: z.string().min(32).max(256),
  })
  .strict();

/** `window.unbuilt` as the desktop preload exposes it; only the server part is read here. */
const DesktopBridge = z.looseObject({ server: Endpoint });

const TOKEN_KEY = "unbuilt.server-token";

interface Host {
  readonly location: { readonly search: string; readonly pathname: string; readonly hash: string };
  readonly history: { replaceState(data: unknown, unused: string, url: string): void };
  readonly sessionStorage: {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
  };
  readonly unbuilt?: unknown;
}

/**
 * The local server to talk to, if any: the desktop shell's preload bridge, or
 * in a browser `?server=<port|http://127.0.0.1:port>&token=<token>`. The token
 * is moved out of the address bar into this tab's session storage so it does
 * not linger in history; reloading the tab keeps the connection.
 */
export function resolveEndpoint(host: Host): ServerEndpoint | null {
  const bridge = DesktopBridge.safeParse(host.unbuilt);
  if (bridge.success) return bridge.data.server;
  const params = new URLSearchParams(host.location.search);
  const server = params.get("server");
  if (server === null) return null;
  const fromUrl = params.get("token");
  if (fromUrl !== null) {
    host.sessionStorage.setItem(TOKEN_KEY, fromUrl);
    params.delete("token");
    const query = params.toString();
    host.history.replaceState(
      null,
      "",
      `${host.location.pathname}${query ? `?${query}` : ""}${host.location.hash}`,
    );
  }
  const token = fromUrl ?? host.sessionStorage.getItem(TOKEN_KEY);
  const url = /^\d+$/.test(server) ? `http://127.0.0.1:${server}` : server;
  const parsed = Endpoint.safeParse({ url, token });
  return parsed.success ? parsed.data : null;
}
