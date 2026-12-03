import { canonicalJson, ErrorCode } from "@unbuilt/contracts";
import { z } from "zod";
import { SemanticDiff } from "./diff.ts";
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
  })
  .strict();
export type AuditEntry = z.infer<typeof AuditEntry>;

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

  list(limit: number): AuditEntry[] {
    return this.entries.slice(-limit);
  }
}
