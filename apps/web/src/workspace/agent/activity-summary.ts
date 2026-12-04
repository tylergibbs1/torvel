import type { StepOutcome } from "@torvel/ui";
import type {
  ActivityStatus,
  AgentActivity,
  DiffRow,
  DiffSubject,
  McpScope,
  UnappliedStatus,
} from "../../data/types.ts";
import { type MessageId, type PlainMessageId, t } from "../../locales/t.ts";
import { isPending } from "./pending.ts";

/**
 * One row of Agent activity: an approval waiting on the user, or one settled transaction of one
 * agent. A transaction is what an agent did in one go: the reads and runs leading up to at most
 * one model edit (so its Undo reverts exactly that edit), split where the agent paused for
 * TRANSACTION_GAP_MS. Waiting approvals come first; the rest newest first, like the feed.
 */
export type ActivityGroup =
  | {
      readonly kind: "pending";
      readonly id: string;
      readonly agent: string;
      readonly item: AgentActivity;
    }
  | {
      readonly kind: "settled";
      readonly id: string;
      readonly agent: string;
      readonly items: readonly [AgentActivity, ...AgentActivity[]];
    };

/** A pause this long between two commands of one agent starts a new transaction. */
export const TRANSACTION_GAP_MS = 30_000;

export const groupItems = (g: ActivityGroup): readonly AgentActivity[] =>
  g.kind === "pending" ? [g.item] : g.items;

/** An attempt to edit the model (applied or not): the command that closes a transaction. */
const isEdit = (a: AgentActivity) => a.scope === "write" || a.diff.length > 0;

/** Folds the feed (newest first) into rows: approvals first, each on its own, then transactions. */
export function groupActivity(feed: readonly AgentActivity[]): ActivityGroup[] {
  const pending: ActivityGroup[] = [];
  const settled: AgentActivity[][] = [];
  // Oldest first, so each transaction collects what led up to its edit.
  let open: AgentActivity[] | null = null;
  for (const item of [...feed].reverse()) {
    if (isPending(item)) {
      pending.unshift({ kind: "pending", id: item.id, agent: item.agent, item });
      continue;
    }
    const last = open?.at(-1);
    const joins =
      open !== null &&
      last !== undefined &&
      last.agent === item.agent &&
      item.at - last.at < TRANSACTION_GAP_MS;
    if (joins && open !== null) open.push(item);
    else {
      open = [item];
      settled.push(open);
    }
    if (isEdit(item)) open = null;
  }
  const rows = settled.reverse().map((items): ActivityGroup => {
    const newestFirst = [...items].reverse() as [AgentActivity, ...AgentActivity[]];
    return {
      kind: "settled",
      id: newestFirst[0].id,
      agent: newestFirst[0].agent,
      items: newestFirst,
    };
  });
  return [...pending, ...rows];
}

type Change = DiffRow["change"];
const CHANGES: readonly Change[] = ["added", "changed", "removed"];
const SUBJECTS: readonly DiffSubject[] = [
  "block",
  "connection",
  "entityType",
  "scenario",
  "schedule",
  "assumption",
  "table",
  "dataset",
  "statistic",
  "dashboard",
  "layout",
  "dynamics",
  "project",
];

/** Commands that do something other than edit, in the user's words. */
type Action = "experiment" | "simulation" | "export" | "undo" | "command";
const ACTIONS: readonly Action[] = ["experiment", "simulation", "export", "undo", "command"];

const actionOf = (command: string): Action =>
  command === "experiment.run"
    ? "experiment"
    : command === "simulation.start"
      ? "simulation"
      : command === "results.export"
        ? "export"
        : command.startsWith("history.")
          ? "undo"
          : "command";

/** One " · "-separated part of a summary: "Changed 3 blocks", "Ran 1 experiment". */
export type Clause =
  | {
      readonly kind: "diff";
      readonly change: Change;
      readonly subject: DiffSubject;
      readonly count: number;
    }
  | { readonly kind: "action"; readonly action: Action; readonly count: number }
  | { readonly kind: "read"; readonly count: number }
  | { readonly kind: "unapplied"; readonly status: UnappliedStatus; readonly count: number };

/** Settled without changing anything, in the order a summary lists them. */
export const UNAPPLIED: readonly UnappliedStatus[] = [
  "rejected",
  "expired",
  "conflict",
  "denied",
  "failed",
];
const isUnapplied = (s: ActivityStatus): s is UnappliedStatus =>
  (UNAPPLIED as readonly ActivityStatus[]).includes(s);

/** What a set of commands did, counted per kind of change and per object (not per field). */
export function summarise(items: readonly AgentActivity[]): Clause[] {
  const objects = new Map<string, Set<string>>();
  const actions = new Map<Action, number>();
  let reads = 0;
  const unapplied = new Map<UnappliedStatus, number>();
  for (const a of items) {
    if (isUnapplied(a.status)) {
      unapplied.set(a.status, (unapplied.get(a.status) ?? 0) + 1);
      continue;
    }
    if (a.diff.length > 0) {
      for (const d of a.diff) {
        const key = `${d.change}:${d.subject}`;
        const ids = objects.get(key) ?? new Set<string>();
        ids.add(d.objectId);
        objects.set(key, ids);
      }
      if (actionOf(a.command) === "undo") actions.set("undo", (actions.get("undo") ?? 0) + 1);
      continue;
    }
    if (a.scope === "read") {
      reads++;
      continue;
    }
    const action = actionOf(a.command);
    actions.set(action, (actions.get(action) ?? 0) + 1);
  }
  const clauses: Clause[] = [];
  for (const change of CHANGES)
    for (const subject of SUBJECTS) {
      const count = objects.get(`${change}:${subject}`)?.size ?? 0;
      if (count > 0) clauses.push({ kind: "diff", change, subject, count });
    }
  for (const action of ACTIONS) {
    const count = actions.get(action) ?? 0;
    if (count > 0) clauses.push({ kind: "action", action, count });
  }
  if (reads > 0) clauses.push({ kind: "read", count: reads });
  for (const status of UNAPPLIED) {
    const count = unapplied.get(status) ?? 0;
    if (count > 0) clauses.push({ kind: "unapplied", status, count });
  }
  return clauses;
}

/** "ask" while an approval waits ("Change 3 blocks"), "done" once it settled ("Changed 3 blocks"). */
export type Tense = "ask" | "done";

const plural = (n: number, one: PlainMessageId, other: PlainMessageId) => t(n === 1 ? one : other);

const NOUN: Readonly<Record<DiffSubject | Action, readonly [PlainMessageId, PlainMessageId]>> = {
  block: ["activity.noun.block", "activity.noun.blocks"],
  connection: ["activity.noun.connection", "activity.noun.connections"],
  entityType: ["activity.noun.entityType", "activity.noun.entityTypes"],
  scenario: ["activity.noun.scenario", "activity.noun.scenarios"],
  schedule: ["activity.noun.schedule", "activity.noun.schedules"],
  assumption: ["activity.noun.assumption", "activity.noun.assumptions"],
  table: ["activity.noun.table", "activity.noun.tables"],
  dataset: ["activity.noun.dataset", "activity.noun.datasets"],
  statistic: ["activity.noun.statistic", "activity.noun.statistics"],
  dashboard: ["activity.noun.dashboard", "activity.noun.dashboards"],
  layout: ["activity.noun.layout", "activity.noun.layouts"],
  dynamics: ["activity.noun.dynamics", "activity.noun.dynamicsPlural"],
  project: ["activity.noun.project", "activity.noun.projects"],
  experiment: ["activity.noun.experiment", "activity.noun.experiments"],
  simulation: ["activity.noun.simulation", "activity.noun.simulations"],
  export: ["activity.noun.export", "activity.noun.exports"],
  undo: ["activity.noun.change", "activity.noun.changes"],
  command: ["activity.noun.command", "activity.noun.commands"],
};

const VERB: Readonly<Record<Change | Action, Readonly<Record<Tense, PlainMessageId>>>> = {
  added: { ask: "activity.verb.add", done: "activity.verb.added" },
  changed: { ask: "activity.verb.change", done: "activity.verb.changed" },
  removed: { ask: "activity.verb.remove", done: "activity.verb.removed" },
  experiment: { ask: "activity.verb.run", done: "activity.verb.ran" },
  simulation: { ask: "activity.verb.start", done: "activity.verb.started" },
  export: { ask: "activity.verb.export", done: "activity.verb.exported" },
  undo: { ask: "activity.verb.undo", done: "activity.verb.undid" },
  command: { ask: "activity.verb.run", done: "activity.verb.ran" },
};

/** "1 change rejected by you": a rejection is the user's, "denied" only a missing scope. */
const OUTCOME = {
  rejected: "activity.outcome.rejected",
  expired: "activity.outcome.expired",
  conflict: "activity.outcome.conflict",
  denied: "activity.outcome.denied",
  failed: "activity.outcome.failed",
} as const satisfies Readonly<Record<UnappliedStatus, MessageId>>;

/** The badge a settled row carries; null for the quiet default (applied) and for pending rows. */
export const STATUS_BADGE: Readonly<
  Record<
    ActivityStatus,
    { readonly tone: "neutral" | "warning" | "danger"; readonly label: PlainMessageId } | null
  >
> = {
  proposed: null,
  applied: null,
  reverted: { tone: "neutral", label: "agentFeed.status.reverted" },
  rejected: { tone: "neutral", label: "agentFeed.status.rejected" },
  expired: { tone: "neutral", label: "agentFeed.status.expired" },
  conflict: { tone: "warning", label: "agentFeed.status.conflict" },
  denied: { tone: "danger", label: "agentFeed.status.denied" },
  failed: { tone: "danger", label: "agentFeed.status.failed" },
};

/** The status every item of a row shares, else null (a mixed row has no single badge). */
export function rowStatus(group: ActivityGroup): ActivityStatus | null {
  const items = groupItems(group);
  const [first] = items;
  if (first === undefined) return null;
  return items.every((a) => a.status === first.status) ? first.status : null;
}

/** What a row says: its line, the badge when the line does not already say it, and a next step. */
export interface RowSummary {
  readonly text: string;
  readonly badge: (typeof STATUS_BADGE)[ActivityStatus];
  /** A next step for outcomes the user can act on (an out-of-date change). */
  readonly hint: PlainMessageId | null;
}

export function rowSummary(group: ActivityGroup): RowSummary {
  const items = groupItems(group);
  const pending = group.kind === "pending";
  // A transaction's outcome is its edit's; one without an edit shares its items' status, if any.
  const edit = items.find(isEdit);
  const status = edit?.status ?? rowStatus(group);
  // An edit that did not apply but has a diff says what it wanted ("Change 1 block"); the badge
  // says why it did not. Without a diff the line itself names the outcome, and there is no badge.
  const tried = edit !== undefined && isUnapplied(edit.status) && edit.diff.length > 0;
  const shown = tried
    ? items.map((a) => (a === edit ? { ...a, status: "applied" as const } : a))
    : items;
  const text = summaryText(shown, pending || tried ? "ask" : "done");
  const said = summarise(shown).some((c) => c.kind === "unapplied" && c.status === status);
  const badge = status === null || said ? null : STATUS_BADGE[status];
  return { text, badge, hint: status === "conflict" ? "agentFeed.conflictHint" : null };
}

export function clauseText(c: Clause, tense: Tense): string {
  switch (c.kind) {
    case "diff": {
      const [one, other] = NOUN[c.subject];
      return t("activity.clause", {
        verb: t(VERB[c.change][tense]),
        n: c.count,
        noun: plural(c.count, one, other),
      });
    }
    case "action": {
      const [one, other] = NOUN[c.action];
      return t("activity.clause", {
        verb: t(VERB[c.action][tense]),
        n: c.count,
        noun: plural(c.count, one, other),
      });
    }
    case "read":
      return t("activity.reads", { count: c.count });
    case "unapplied":
      return t(OUTCOME[c.status], { count: c.count });
  }
}

/** The row's one line: clauses joined by " · ", or the command itself when nothing is countable. */
export function summaryText(items: readonly AgentActivity[], tense: Tense): string {
  const clauses = summarise(items);
  if (clauses.length === 0) return items[0]?.command ?? "";
  return clauses.map((c) => clauseText(c, tense)).join(" · ");
}

/** A scope chip is shown only when it is not the default (write); null when the row mixes scopes. */
export function unusualScope(items: readonly AgentActivity[]): McpScope | null {
  const [first] = items;
  if (first === undefined || items.some((a) => a.scope !== first.scope)) return null;
  return first.scope === "write" ? null : first.scope;
}

/** A diff's rows per object, in first-seen order, with how many fields each one changed. */
export interface ObjectDiff {
  readonly objectId: string;
  readonly object: string;
  readonly subject: DiffSubject;
  readonly change: Change;
  readonly rows: readonly DiffRow[];
}

export function groupByObject(rows: readonly DiffRow[]): ObjectDiff[] {
  const byId = new Map<string, { head: DiffRow; rows: DiffRow[] }>();
  for (const r of rows) {
    const key = `${r.subject}:${r.objectId}`;
    const entry = byId.get(key);
    if (entry === undefined) byId.set(key, { head: r, rows: [r] });
    else entry.rows.push(r);
  }
  return [...byId.values()].map(({ head, rows: list }) => ({
    objectId: head.objectId,
    object: head.object,
    subject: head.subject,
    change: head.change,
    rows: list,
  }));
}

/** Blocks a set of changes touched, for "Show on canvas". */
export function touchedBlocks(items: readonly AgentActivity[]): string[] {
  const ids = new Set<string>();
  for (const a of items) for (const d of a.diff) if (d.subject === "block") ids.add(d.objectId);
  return [...ids];
}

/** A row's folded line: what it did, and how many steps when there was more than one. */
export function rowTitle(group: ActivityGroup): string {
  const { text } = rowSummary(group);
  const n = groupItems(group).length;
  return n > 1
    ? t("activity.titleWithSteps", { summary: text, steps: t("activity.steps", { count: n }) })
    : text;
}

/** How a step ended, as a run-status shape: applied finished, refused or undone stopped. */
const STEP_OUTCOME: Readonly<Record<ActivityStatus, StepOutcome>> = {
  proposed: "working",
  applied: "finished",
  reverted: "stopped",
  rejected: "stopped",
  expired: "stopped",
  conflict: "stopped",
  denied: "failed",
  failed: "failed",
};

/** The outcome in words, for the step's glyph. */
export const STEP_OUTCOME_LABEL: Readonly<Record<ActivityStatus, PlainMessageId>> = {
  proposed: "activity.stepWaiting",
  applied: "activity.stepDone",
  reverted: "agentFeed.status.reverted",
  rejected: "agentFeed.status.rejected",
  expired: "agentFeed.status.expired",
  conflict: "agentFeed.status.conflict",
  denied: "agentFeed.status.denied",
  failed: "agentFeed.status.failed",
};

export interface StepLine {
  readonly item: AgentActivity;
  readonly label: string;
  readonly outcome: StepOutcome;
}

/** A row's steps in the order they ran, each said as what it did, with its outcome. */
export function stepsOf(group: ActivityGroup): StepLine[] {
  return [...groupItems(group)].reverse().map((item) => ({
    item,
    label: summaryText([item], isPending(item) ? "ask" : "done"),
    outcome: STEP_OUTCOME[item.status],
  }));
}

/**
 * The agent is still mid-transaction: nothing closed it with an edit yet and it acted within the
 * gap. Approvals wait on the user, not the agent, so they are never "working".
 */
export function isWorking(group: ActivityGroup, now: number): boolean {
  if (group.kind === "pending") return false;
  const [newest] = group.items;
  return !group.items.some(isEdit) && now - newest.at < TRANSACTION_GAP_MS;
}

/** A waiting approval as a question: "claude wants to change 1 block". */
export function askQuestion(group: ActivityGroup): string {
  return t("approval.question", {
    agent: group.agent,
    what: lowerFirst(summaryText(groupItems(group), "ask")),
  });
}

/** "Changed 1 block" as the end of a sentence: "claude changed 1 block". */
export const lowerFirst = (text: string): string =>
  text.charAt(0).toLocaleLowerCase() + text.slice(1);
