import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { TorvelError } from "@torvel/contracts";
import { z } from "zod";
import {
  PresenceCommand,
  type PresenceLevel,
  PresenceLevel as PresenceLevelSchema,
  type PresenceMethod,
  PresenceMethod as PresenceMethodSchema,
} from "./presence-wire.ts";

export {
  PRESENCE_COMMANDS,
  PresenceCommand,
  PresenceLevel,
  PresenceMethod,
} from "./presence-wire.ts";

/**
 * Human-presence proofs for privileged GUI commands.
 *
 * The desktop main process holds a key it shares only with the server it
 * spawns (over the child's stdin, never the environment or the renderer).
 * After the OS confirms a person is present (Touch ID or account password,
 * Windows Hello), main mints one short-lived proof per command call. The
 * server accepts a privileged GUI command only with an unused, unexpired proof
 * for that command and target. Renderer JavaScript, and an agent driving the
 * window through OS accessibility, cannot mint one.
 */

const PresenceClaims = z
  .object({
    v: z.literal(1),
    nonce: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/),
    command: PresenceCommand,
    /** The approval id an accept/reject is for; null for commands without one. */
    target: z.string().max(128).nullable(),
    method: PresenceMethodSchema,
    presence: PresenceLevelSchema,
    /** Expiry, ms since the epoch. */
    exp: z.number().int().positive(),
  })
  .strict();
export type PresenceClaims = z.infer<typeof PresenceClaims>;

/** How long a proof stays valid after the OS prompt succeeded. */
export const PRESENCE_TTL_MS = 60_000;
/** Bytes of the shared key; main writes it to the server as base64url on one stdin line. */
export const PRESENCE_KEY_BYTES = 32;

export function newPresenceKey(): Buffer {
  return randomBytes(PRESENCE_KEY_BYTES);
}

export function parsePresenceKey(text: string): Buffer {
  const key = Buffer.from(text.trim(), "base64url");
  if (key.length !== PRESENCE_KEY_BYTES) {
    throw new Error(`The presence key must be ${PRESENCE_KEY_BYTES} bytes of base64url`);
  }
  return key;
}

const sign = (key: Buffer, body: string) => createHmac("sha256", key).update(body).digest();

export interface MintRequest {
  readonly command: PresenceCommand;
  readonly target: string | null;
  readonly method: PresenceMethod;
  readonly presence: PresenceLevel;
}

/** One single-use proof: `<base64url claims>.<base64url HMAC>`. Main process only. */
export function mintPresenceProof(key: Buffer, req: MintRequest, now = Date.now()): string {
  const claims: PresenceClaims = {
    v: 1,
    nonce: randomBytes(18).toString("base64url"),
    command: req.command,
    target: req.target,
    method: req.method,
    presence: req.presence,
    exp: now + PRESENCE_TTL_MS,
  };
  const body = Buffer.from(JSON.stringify(claims)).toString("base64url");
  return `${body}.${sign(key, body).toString("base64url")}`;
}

/** What a verified proof tells the audit log. */
export interface PresenceRecord {
  readonly presence: PresenceLevel;
  readonly method: PresenceMethod;
}

const denied = (message: string) =>
  new TorvelError(
    "presence_required",
    `${message} Approving agent changes, creating agent tokens and widening agent permissions in the desktop app need the user to confirm with Touch ID, Windows Hello or their account password.`,
  );

/** Server side: checks proofs and remembers spent nonces until they expire. */
export class PresenceGate {
  private readonly key: Buffer;
  private readonly now: () => number;
  private readonly spent = new Map<string, number>();

  constructor(key: Buffer, now: () => number = Date.now) {
    this.key = key;
    this.now = now;
  }

  /** The proof's record when it is valid for `command` on `target`; throws `presence_required` otherwise. */
  consume(proof: string | null, command: PresenceCommand, target: string | null): PresenceRecord {
    if (proof === null) throw denied(`${command} needs a presence proof from the desktop app.`);
    const [body, mac, extra] = proof.split(".");
    if (body === undefined || mac === undefined || extra !== undefined) {
      throw denied("The presence proof is malformed.");
    }
    const given = Buffer.from(mac, "base64url");
    const expected = sign(this.key, body);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      throw denied("The presence proof is not valid.");
    }
    let claims: PresenceClaims;
    try {
      claims = PresenceClaims.parse(JSON.parse(Buffer.from(body, "base64url").toString("utf8")));
    } catch {
      throw denied("The presence proof is malformed.");
    }
    const now = this.now();
    this.forgetExpired(now);
    if (claims.exp <= now) throw denied("The presence proof has expired.");
    if (claims.command !== command || claims.target !== target) {
      throw denied(`The presence proof was issued for another action than ${command}.`);
    }
    if (this.spent.has(claims.nonce)) throw denied("The presence proof was already used.");
    this.spent.set(claims.nonce, claims.exp);
    return { presence: claims.presence, method: claims.method };
  }

  private forgetExpired(now: number): void {
    for (const [nonce, exp] of this.spent) if (exp <= now) this.spent.delete(nonce);
  }
}
