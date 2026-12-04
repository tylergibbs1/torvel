import { z } from "zod";
import type { ServerEndpoint } from "./client.ts";

const LOOPBACK = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/;

const Endpoint = z
  .object({
    url: z.string().regex(LOOPBACK, "only a loopback http server is accepted"),
    token: z.string().min(32).max(256),
  })
  .strict();

/** `window.torvel` as the desktop preload exposes it; only the server part is read here. */
const DesktopBridge = z.looseObject({ server: Endpoint });

const TOKEN_KEY = "torvel.server-token";

interface Host {
  readonly location: { readonly search: string; readonly pathname: string; readonly hash: string };
  readonly history: { replaceState(data: unknown, unused: string, url: string): void };
  readonly sessionStorage: {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
  };
  readonly torvel?: unknown;
}

/** What is wrong with a server address the window was opened with. */
export type MisconfiguredProblem =
  /** `?server=` without a token, in the address or this tab's storage. */
  | "token-missing"
  /** A token that cannot be one the server issued (wrong length). */
  | "token-invalid"
  /** Not a loopback http address: the token is never sent anywhere else. */
  | "address-invalid";

/**
 * Where this window's workspace comes from. The built-in sample is its own choice, never what a
 * server request turns into: a window asked to use a server either uses it or says why it cannot.
 */
export type SourceChoice =
  | { readonly kind: "server"; readonly endpoint: ServerEndpoint }
  | {
      readonly kind: "sample";
      /** `requested`: `?sample` in the address; `no-server`: nothing named a server. */
      readonly why: "requested" | "no-server";
    }
  | {
      readonly kind: "misconfigured";
      readonly problem: MisconfiguredProblem;
      /** The address as given, to show back to the user. */
      readonly server: string;
    };

/**
 * Reads the choice from the window: `?sample` opens the built-in sample; else the desktop
 * shell's preload bridge, or in a browser `?server=<port|http://127.0.0.1:port>&token=<token>`.
 * The token is moved out of the address bar into this tab's session storage so it does not
 * linger in history; reloading the tab keeps the connection.
 */
export function resolveSourceChoice(host: Host): SourceChoice {
  const params = new URLSearchParams(host.location.search);
  if (params.has("sample")) return { kind: "sample", why: "requested" };
  const bridge = DesktopBridge.safeParse(host.torvel);
  if (bridge.success) return { kind: "server", endpoint: bridge.data.server };
  // The desktop shell always names its server; one it cannot read is an error, not "no server".
  if (typeof host.torvel === "object" && host.torvel !== null && "server" in host.torvel)
    return { kind: "misconfigured", problem: "token-invalid", server: "" };
  const server = params.get("server");
  if (server === null) return { kind: "sample", why: "no-server" };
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
  if (!LOOPBACK.test(url)) return { kind: "misconfigured", problem: "address-invalid", server };
  if (token === null) return { kind: "misconfigured", problem: "token-missing", server: url };
  const parsed = Endpoint.safeParse({ url, token });
  if (!parsed.success) return { kind: "misconfigured", problem: "token-invalid", server: url };
  return { kind: "server", endpoint: parsed.data };
}
