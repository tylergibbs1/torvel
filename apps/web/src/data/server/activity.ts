import type { AuditEntry, PendingApproval, SemanticDiff } from "@torvel/commands/wire";
import { OBJECT_KIND_LABELS, type ObjectKind } from "@torvel/contracts";
import type { z } from "zod";
import { t } from "../../locales/t.ts";
import {
  connectionName,
  fieldLabel,
  type ModelNames,
  NO_NAMES,
  objectName,
  valueText,
  words,
} from "../human-text.ts";
import type { ActivityStatus, AgentActivity, DiffRow, DiffSubject } from "../types.ts";
import { CONTENTS, patchContent, patchesOf } from "./diff-contents.ts";

type Audit = z.infer<typeof AuditEntry>;
type Approval = z.infer<typeof PendingApproval>;
type Diff = z.infer<typeof SemanticDiff>;

/** Commands issued by anyone but the GUI itself: agents, the CLI. */
export const isAgentEntry = (e: Audit) => e.actor !== "gui";

const agentName = (actor: string) => (actor.startsWith("mcp:") ? actor.slice(4) : actor);
const epoch = (iso: string) => {
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? 0 : t;
};
const clock = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toTimeString().slice(0, 8);
};

const SUBJECT: Readonly<Record<Diff["entries"][number]["collection"], DiffSubject>> = {
  project: "project",
  entityTypes: "entityType",
  objects: "block",
  connections: "connection",
  schedules: "schedule",
  tables: "table",
  datasets: "dataset",
  statistics: "statistic",
  dashboards: "dashboard",
  assumptions: "assumption",
  scenarios: "scenario",
  viewerParameters: "project",
  layout: "layout",
  dynamics: "dynamics",
};

/**
 * Field-level rows of a semantic diff, in the user's words (human-text.ts): object names, field
 * labels and values with units. `names` is the model as the GUI knows it now; a removed object
 * still has its name in its own `before` record.
 */
export function diffRows(diff: Diff | null, names: ModelNames = NO_NAMES): readonly DiffRow[] {
  if (diff === null) return [];
  const rows: DiffRow[] = [];
  for (const e of diff.entries) {
    const b = e.before;
    const a = e.after;
    const record = isRecord(a) ? a : isRecord(b) ? b : null;
    const own = typeof record?.name === "string" ? record.name : undefined;
    const kindKey = typeof record?.kind === "string" ? record.kind : undefined;
    const kind =
      kindKey !== undefined && kindKey in OBJECT_KIND_LABELS
        ? (kindKey as ObjectKind)
        : names.kind(e.id);
    const ends =
      typeof record?.from === "string" && typeof record.to === "string"
        ? { from: record.from, to: record.to }
        : undefined;
    const item = {
      objectId: e.id,
      object: ends !== undefined ? connectionName(ends, names) : objectName(e.id, names, own),
      subject: SUBJECT[e.collection],
    };
    if (e.change === "changed" && e.collection === "scenarios") {
      rows.push(
        ...patchRows(b, a, names).map((c) => ({ ...item, change: "changed" as const, ...c })),
      );
    }
    if (e.change === "changed" && isRecord(b) && isRecord(a)) {
      for (const key of new Set([...Object.keys(b), ...Object.keys(a)])) {
        if (e.collection === "scenarios" && key === "patches") continue;
        if (JSON.stringify(b[key]) !== JSON.stringify(a[key])) {
          rows.push({
            ...item,
            change: "changed",
            field: fieldLabel(kind, key),
            before: valueText(b[key], names),
            after: valueText(a[key], names),
          });
        }
      }
    } else if (e.change === "changed") {
      rows.push({
        ...item,
        change: "changed",
        field: words(e.collection),
        before: valueText(b, names),
        after: valueText(a, names),
      });
    } else {
      const contents = CONTENTS[e.collection](e.change === "added" ? a : b, names, e.id);
      rows.push({ ...item, change: e.change, field: null, before: "", after: "", contents });
    }
  }
  return rows;
}

/** A changed scenario's patches that differ, each against what it replaced or the baseline. */
function patchRows(before: unknown, after: unknown, names: ModelNames) {
  const was = patchesOf(before);
  const now = patchesOf(after);
  return [...new Set([...was.keys(), ...now.keys()])].flatMap((key) => {
    const b = was.get(key);
    const a = now.get(key);
    if (JSON.stringify(b?.value) === JSON.stringify(a?.value)) return [];
    const patch = a ?? b;
    if (patch === undefined) return [];
    const base = names.baseline(patch.objectId, patch.path);
    const c = patchContent(
      { ...patch, value: a === undefined ? base : a.value },
      names,
      b === undefined ? base : b.value,
    );
    return [{ field: c.field, before: c.before ?? t("human.none"), after: c.after }];
  });
}

function summary(e: Audit): string {
  if (!e.ok) return `${e.command} failed (${e.errorCode ?? "error"})`;
  const changes = e.diff?.entries.length ?? 0;
  if (changes > 0)
    return `${changes} change${changes === 1 ? "" : "s"}, revision ${e.revisionBefore} → ${e.revisionAfter}`;
  return e.input === "{}" || e.input === "null" ? e.command : `${e.command} ${e.input}`;
}

/** The activity status an audit entry stands for; every error code lands somewhere. */
export function statusOf(e: Pick<Audit, "ok" | "errorCode" | "command">): ActivityStatus {
  if (e.ok) return e.command === "history.undo" ? "reverted" : "applied";
  switch (e.errorCode) {
    case "approval_rejected":
      return "rejected";
    case "approval_timeout":
      return "expired";
    case "conflict":
      return "conflict";
    case "permission_denied":
    case "unauthorized":
      return "denied";
    default:
      return "failed";
  }
}

export function fromAudit(e: Audit, names: ModelNames = NO_NAMES): AgentActivity {
  return {
    id: `audit_${e.seq}`,
    time: clock(e.at),
    at: epoch(e.at),
    agent: agentName(e.actor),
    command: e.command,
    scope: e.scope,
    summary: summary(e),
    diff: diffRows(e.diff, names),
    status: statusOf(e),
    revision:
      e.ok && e.scope === "write" && e.revisionAfter > e.revisionBefore ? e.revisionAfter : null,
    simTime: e.simTimeMs === null ? null : e.simTimeMs / 1000,
    approvalId: e.approvalId ?? null,
  };
}

export function fromApproval(a: Approval, names: ModelNames = NO_NAMES): AgentActivity {
  return {
    id: a.id,
    time: clock(a.createdAt),
    at: epoch(a.createdAt),
    agent: agentName(a.actor),
    command: a.command,
    scope: a.scope,
    summary: "",
    diff: diffRows(a.diff, names),
    status: "proposed",
    revision: null,
    simTime: null,
    approvalId: a.id,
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

/**
 * Newest first: pending approvals, then the audit trail (an `audit.list` page, already newest
 * first), with reverted transactions marked.
 */
export function activityFeed(
  entries: readonly Audit[],
  approvals: readonly Approval[],
  names: ModelNames = NO_NAMES,
): AgentActivity[] {
  const feed = [
    ...approvals.map((a) => fromApproval(a, names)).reverse(),
    ...entries.filter(isAgentEntry).map((e) => fromAudit(e, names)),
  ];
  return entries
    .map(revertedRevision)
    .reduce<AgentActivity[]>((f, r) => (r === null ? f : markReverted(f, r)), feed);
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
