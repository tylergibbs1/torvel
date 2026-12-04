import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { sha256 } from "./protocol.ts";

/**
 * Mutual authentication with a shared key (HMAC-SHA256). The coordinator signs method, path,
 * time, a fresh nonce and the body hash; the worker refuses a bad signature, a time more than
 * `MAX_SKEW_MS` away from its clock, or a nonce it has seen. The worker signs its reply bound to
 * that nonce and the reply body, so a coordinator accepts only answers to its own requests from a
 * key holder. This authenticates; it does not encrypt (SECURITY.md: tunnel it for secrecy).
 */
export const HEADERS = {
  time: "x-torvel-time",
  nonce: "x-torvel-nonce",
  signature: "x-torvel-signature",
} as const;

export const MAX_SKEW_MS = 120_000;

/** A worker key: at least 32 random bytes. Only `parseWorkerKey` and `newWorkerKey` make one. */
export type WorkerKey = Buffer & { readonly __brand: "WorkerKey" };

const KEY_BYTES = 32;

/** A new key as the hex text a key file holds. */
export function newWorkerKey(): string {
  return `${randomBytes(KEY_BYTES).toString("hex")}\n`;
}

/** Parses key file text: hex of at least 32 bytes. Null when it is not a usable key. */
export function parseWorkerKey(text: string): WorkerKey | null {
  const hex = text.trim();
  if (!/^(?:[0-9a-f]{2}){32,}$/i.test(hex)) return null;
  return Buffer.from(hex, "hex") as WorkerKey;
}

const mac = (key: WorkerKey, text: string) => createHmac("sha256", key).update(text).digest();

const requestText = (method: string, path: string, time: string, nonce: string, body: string) =>
  `request\n${method}\n${path}\n${time}\n${nonce}\n${sha256(body)}`;

const replyText = (nonce: string, status: number, body: string) =>
  `reply\n${nonce}\n${status}\n${sha256(body)}`;

function same(expected: Buffer, hex: string | undefined): boolean {
  if (hex === undefined || !/^[0-9a-f]{64}$/.test(hex)) return false;
  return timingSafeEqual(expected, Buffer.from(hex, "hex"));
}

export interface SignedRequest {
  readonly headers: Record<string, string>;
  readonly nonce: string;
}

export function signRequest(
  key: WorkerKey,
  method: string,
  path: string,
  body: string,
  now: number = Date.now(),
): SignedRequest {
  const time = String(now);
  const nonce = randomBytes(16).toString("hex");
  return {
    nonce,
    headers: {
      [HEADERS.time]: time,
      [HEADERS.nonce]: nonce,
      [HEADERS.signature]: mac(key, requestText(method, path, time, nonce, body)).toString("hex"),
    },
  };
}

export function signReply(key: WorkerKey, nonce: string, status: number, body: string): string {
  return mac(key, replyText(nonce, status, body)).toString("hex");
}

export function replyIsAuthentic(
  key: WorkerKey,
  nonce: string,
  status: number,
  body: string,
  signature: string | null,
): boolean {
  return same(mac(key, replyText(nonce, status, body)), signature ?? undefined);
}

/** Remembers nonces for twice the allowed skew, so a captured request cannot be replayed. */
export class NonceLedger {
  private readonly seen = new Map<string, number>();

  /** True the first time a nonce is offered within its window. */
  admit(nonce: string, now: number): boolean {
    for (const [n, at] of this.seen) {
      if (now - at <= 2 * MAX_SKEW_MS) break;
      this.seen.delete(n);
    }
    if (this.seen.has(nonce)) return false;
    this.seen.set(nonce, now);
    return true;
  }
}

/** The nonce of a request the worker should serve, or null for one it must refuse. */
export function verifyRequest(
  key: WorkerKey,
  ledger: NonceLedger,
  request: {
    readonly method: string;
    readonly path: string;
    readonly body: string;
    readonly header: (name: string) => string | undefined;
  },
  now: number = Date.now(),
): string | null {
  const time = request.header(HEADERS.time);
  const nonce = request.header(HEADERS.nonce);
  const signature = request.header(HEADERS.signature);
  if (time === undefined || nonce === undefined || !/^[0-9a-f]{32}$/.test(nonce)) return null;
  if (!/^\d{1,16}$/.test(time) || Math.abs(now - Number(time)) > MAX_SKEW_MS) return null;
  const expected = mac(key, requestText(request.method, request.path, time, nonce, request.body));
  if (!same(expected, signature)) return null;
  return ledger.admit(nonce, now) ? nonce : null;
}
