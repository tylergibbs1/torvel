import { canonicalJson, ErrorCode } from "@torvel/contracts";
import { z } from "zod";
import { SemanticDiff } from "./diff.ts";
import { PresenceLevel } from "./presence-wire.ts";
import { Scope } from "./scope.ts";

export const AuditEntry = z
  .object({
    seq: z.number().int().positive(),
    at: z.string(),
    actor: z.string(),
    command: z.string(),
    scope: Scope,
    /** Canonical JSON of the input, truncated. */
    input: z.string(),
    ok: z.boolean(),
    errorCode: ErrorCode.nullable(),
    revisionBefore: z.number().int(),
    revisionAfter: z.number().int(),
    diff: SemanticDiff.nullable(),
    /** Model time of the open interactive playback when the command ran; null when none was open. */
    simTimeMs: z.number().int().nonnegative().nullable(),
    /** How the user confirmed a privileged GUI command; absent when none was needed. */
    presence: PresenceLevel.optional(),
    /** The approval this command waited for (accepted, rejected or expired); absent when none. */
    approvalId: z.string().min(1).optional(),
  })
  .strict();
export type AuditEntry = z.infer<typeof AuditEntry>;

/** One page of `audit.list`, newest first. */
export const AuditPage = z
  .object({
    entries: z.array(AuditEntry),
    /** Entries the log holds across all pages. */
    total: z.number().int().nonnegative(),
    /** Pass as cursor for the next (older) page; null on the last page. */
    nextCursor: z.string().nullable(),
  })
  .strict();
export type AuditPage = z.infer<typeof AuditPage>;

/** A page cursor: the sequence number to list entries before. */
export const AuditCursor = z.string().regex(/^[1-9]\d*$/);

const MAX_INPUT_CHARS = 400;

export function summarizeInput(input: unknown): string {
  let text: string;
  try {
    text = canonicalJson(input ?? null);
  } catch {
    text = String(input);
  }
  return text.length > MAX_INPUT_CHARS ? `${text.slice(0, MAX_INPUT_CHARS)}…` : text;
}

/** Bounded, append-only record of every dispatched command. */
export class AuditLog {
  private readonly entries: AuditEntry[] = [];
  private seq = 0;
  private readonly limit: number;

  constructor(limit = 1000) {
    this.limit = limit;
  }

  append(entry: Omit<AuditEntry, "seq">): AuditEntry {
    const full = { ...entry, seq: ++this.seq };
    this.entries.push(full);
    if (this.entries.length > this.limit) this.entries.shift();
    return full;
  }

  /**
   * Newest first, up to `limit` entries older than `cursor`. The cursor is a sequence
   * number, so entries appended between pages never shift the next page.
   */
  page(limit: number, cursor?: z.infer<typeof AuditCursor>): AuditPage {
    const before = cursor === undefined ? Number.POSITIVE_INFINITY : Number(cursor);
    const older = this.entries.filter((e) => e.seq < before);
    const entries = older.slice(-limit).reverse();
    const oldest = entries.at(-1);
    return {
      entries,
      total: this.entries.length,
      nextCursor: oldest !== undefined && older.length > limit ? String(oldest.seq) : null,
    };
  }
}
