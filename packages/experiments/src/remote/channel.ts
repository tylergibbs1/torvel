import { request as httpRequest, type IncomingHttpHeaders } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import { connect, type PeerCertificate } from "node:tls";
import { type CertPin, parseCertPin, pinOfDer } from "./identity.ts";

/**
 * Where a worker is and how to reach it. TLS with a pinned certificate is the only channel across
 * machines; plaintext exists only for a worker on this machine started with `--insecure-local`
 * (or the local end of an SSH tunnel). Only `parseWorkerEndpoint` makes one.
 */
export type WorkerEndpoint =
  | { readonly kind: "tls"; readonly origin: string; readonly pin: CertPin }
  | { readonly kind: "loopback"; readonly origin: string };

export type Parsed<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly message: string };

/** Whether a host name or address is this machine's loopback. */
export function isLoopback(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, "").toLowerCase();
  if (h === "localhost" || h === "::1") return true;
  if (h.startsWith("::ffff:")) return isLoopback(h.slice(7));
  return isIP(h) === 4 && h.startsWith("127.");
}

/** Parses a worker URL and the fingerprint the user paired it with. */
export function parseWorkerEndpoint(url: string, fingerprint?: string): Parsed<WorkerEndpoint> {
  const u = URL.canParse(url) ? new URL(url) : null;
  if (u === null || (u.protocol !== "https:" && u.protocol !== "http:")) {
    return { ok: false, message: `${url} is not an https:// worker URL` };
  }
  if (u.protocol === "http:") {
    if (!isLoopback(u.hostname)) {
      return {
        ok: false,
        message: `Refusing plaintext to ${u.host}: across machines a worker speaks TLS (https://, with its fingerprint). Plain http:// is only for a worker on this machine started with --insecure-local.`,
      };
    }
    return { ok: true, value: { kind: "loopback", origin: u.origin } };
  }
  if (fingerprint === undefined) {
    return {
      ok: false,
      message: `${u.origin} needs its fingerprint: the worker prints it when it starts (and \`torvel worker identity <file>\` prints it).`,
    };
  }
  const pin = parseCertPin(fingerprint);
  if (pin === null) {
    return { ok: false, message: `${fingerprint} is not a sha256 certificate fingerprint` };
  }
  return { ok: true, value: { kind: "tls", origin: u.origin, pin } };
}

/** How each request reaches the worker: plaintext, or TLS that trusts only the pinned certificate. */
export type Route =
  | { readonly kind: "loopback"; readonly origin: string }
  | { readonly kind: "tls"; readonly origin: string; readonly pin: CertPin; readonly ca: string };

const pemOf = (raw: Buffer) =>
  `-----BEGIN CERTIFICATE-----\n${raw
    .toString("base64")
    .match(/.{1,64}/g)
    ?.join("\n")}\n-----END CERTIFICATE-----\n`;

/**
 * Opens a TLS connection without sending anything, and keeps the worker's certificate when its
 * fingerprint is the pinned one. Every later request trusts that certificate alone.
 */
export function route(endpoint: WorkerEndpoint, signal: AbortSignal): Promise<Parsed<Route>> {
  if (endpoint.kind === "loopback") return Promise.resolve({ ok: true, value: endpoint });
  const u = new URL(endpoint.origin);
  return new Promise((resolve) => {
    const socket = connect({
      host: u.hostname.replace(/^\[|\]$/g, ""),
      port: Number(u.port || 443),
      rejectUnauthorized: false,
      minVersion: "TLSv1.3",
    });
    const done = (r: Parsed<Route>) => {
      socket.destroy();
      resolve(r);
    };
    signal.addEventListener("abort", () =>
      done({ ok: false, message: `worker ${endpoint.origin} did not answer in time` }),
    );
    socket.once("error", (err) =>
      done({ ok: false, message: `worker ${endpoint.origin} unreachable: ${err.message}` }),
    );
    socket.once("secureConnect", () => {
      const raw = socket.getPeerX509Certificate()?.raw;
      if (raw === undefined || pinOfDer(raw) !== endpoint.pin) {
        return done({
          ok: false,
          message: `worker ${endpoint.origin} presented a certificate whose fingerprint is not ${endpoint.pin}; check the fingerprint the worker printed`,
        });
      }
      done({ ok: true, value: { ...endpoint, ca: pemOf(raw) } });
    });
  });
}

export interface Reply {
  readonly status: number;
  readonly headers: IncomingHttpHeaders;
  readonly text: string;
}

/** One POST over the route; rejects on a network error or a certificate that is not the pinned one. */
export function post(
  r: Route,
  path: string,
  headers: Record<string, string>,
  body: string,
  signal?: AbortSignal,
): Promise<Reply> {
  const url = new URL(path, r.origin);
  const options = {
    method: "POST",
    headers: { ...headers, "content-length": String(Buffer.byteLength(body)) },
    ...(signal ? { signal } : {}),
  };
  return new Promise((resolve, reject) => {
    const onReply = (res: import("node:http").IncomingMessage) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () =>
        resolve({
          status: res.statusCode ?? 0,
          headers: res.headers,
          text: Buffer.concat(chunks).toString("utf8"),
        }),
      );
      res.on("error", reject);
    };
    const req =
      r.kind === "loopback"
        ? httpRequest(url, options, onReply)
        : httpsRequest(
            url,
            {
              ...options,
              ca: r.ca,
              minVersion: "TLSv1.3",
              agent: false,
              // The chain is checked against the pinned certificate; this replaces the host-name
              // check, which a self-signed worker certificate cannot pass.
              checkServerIdentity: (_host: string, cert: PeerCertificate) =>
                pinOfDer(cert.raw) === r.pin
                  ? undefined
                  : new Error(`certificate is not the pinned ${r.pin}`),
            },
            onReply,
          );
    req.on("error", reject);
    req.end(body);
  });
}
