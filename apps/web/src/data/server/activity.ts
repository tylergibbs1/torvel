import type { AuditEntry, PendingApproval, SemanticDiff } from "@unbuilt/commands/wire";
import type { z } from "zod";
import type { AgentActivity, DiffRow } from "../types.ts";

type Audit = z.infer<typeof AuditEntry>;
type Approval = z.infer<typeof PendingApproval>;
type Diff = z.infer<typeof SemanticDiff>;

const MAX_DIFF_ROWS = 20;

/** Commands issued by anyone but the GUI itself: agents, the CLI. */
export const isAgentEntry = (e: Audit) => e.actor !== "gui";

const agentName = (actor: string) => (actor.startsWith("mcp:") ? actor.slice(4) : actor);
const clock = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toTimeString().slice(0, 8);
};
const short = (v: unknown) => {
  const text = v === undefined ? "" : typeof v === "string" ? v : JSON.stringify(v);
  return text.length > 60 ? `${text.slice(0, 59)}…` : text;
};

/** Field-level rows of a semantic diff, as the activity feed shows them. */
export function diffRows(diff: Diff | null): readonly DiffRow[] {
  if (diff === null) return [];
  const rows: { object: string; field: string; before: string; after: string }[] = [];
  for (const e of diff.entries) {
    const b = e.before;
    const a = e.after;
    const record = isRecord(a) ? a : isRecord(b) ? b : null;
    const named = record?.name;
    const object = typeof named === "string" ? named : e.id;
    if (e.change === "changed" && isRecord(b) && isRecord(a)) {
      for (const key of new Set([...Object.keys(b), ...Object.keys(a)])) {
        if (JSON.stringify(b[key]) !== JSON.stringify(a[key])) {
          rows.push({ object, field: key, before: short(b[key]), after: short(a[key]) });
        }
      }
    } else {
      rows.push({ object, field: e.collection, before: short(b), after: short(a) });
    }
  }
  return rows.slice(0, MAX_DIFF_ROWS);
}

function summary(e: Audit): string {
  if (!e.ok) return `${e.command} failed (${e.errorCode ?? "error"})`;
  const changes = e.diff?.entries.length ?? 0;
  if (changes > 0)
    return `${changes} change${changes === 1 ? "" : "s"}, revision ${e.revisionBefore} → ${e.revisionAfter}`;
  return e.input === "{}" || e.input === "null" ? e.command : `${e.command} ${e.input}`;
}

export function fromAudit(e: Audit): AgentActivity {
  return {
    id: `audit_${e.seq}`,
    time: clock(e.at),
    agent: agentName(e.actor),
    command: e.command,
    scope: e.scope,
    summary: summary(e),
    diff: diffRows(e.diff),
    status: !e.ok ? "denied" : e.command === "history.undo" ? "reverted" : "applied",
    revision:
      e.ok && e.scope === "write" && e.revisionAfter > e.revisionBefore ? e.revisionAfter : null,
  };
}

export function fromApproval(a: Approval): AgentActivity {
  return {
    id: a.id,
    time: clock(a.createdAt),
    agent: agentName(a.actor),
    command: a.command,
    scope: a.scope,
    summary: `Waiting for your approval: ${a.command}`,
    diff: diffRows(a.diff),
    status: "proposed",
    revision: null,
  };
}

/** The revision a successful `history.revert` entry reverted, read from its recorded input. */
export function revertedRevision(e: Audit): number | null {
  if (!e.ok || e.command !== "history.revert") return null;
  try {
    const input = JSON.parse(e.input) as { revision?: unknown };
    return typeof input.revision === "number" ? input.revision : null;
  } catch {
    return null;
  }
}

/** Marks the transaction that produced `revision` as reverted; it can no longer be undone. */
export function markReverted(
  activity: readonly AgentActivity[],
  revision: number,
): AgentActivity[] {
  return activity.map((a) =>
    a.revision === revision ? { ...a, status: "reverted", revision: null } : a,
  );
}

/** Newest first: pending approvals, then the audit trail, with reverted transactions marked. */
export function activityFeed(
  entries: readonly Audit[],
  approvals: readonly Approval[],
): AgentActivity[] {
  const feed = [
    ...approvals.map(fromApproval).reverse(),
    ...entries.filter(isAgentEntry).map(fromAudit).reverse(),
  ];
  return entries
    .map(revertedRevision)
    .reduce<AgentActivity[]>((f, r) => (r === null ? f : markReverted(f, r)), feed);
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
