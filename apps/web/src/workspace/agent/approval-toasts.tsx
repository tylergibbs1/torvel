import { showToast, type ToastAction } from "@torvel/ui";
import type { AgentAccess, WorkspaceSource } from "../../data/source.ts";
import type { AgentActivity, DiffContent, DiffRow } from "../../data/types.ts";
import { t } from "../../locales/t.ts";
import { panelCollapsed } from "../../state/panels.ts";
import { useUi } from "../../state/ui-store.ts";
import { agentFailure } from "./agent-actions.ts";
import { pendingApprovals } from "./pending.ts";

/** One diff row in a line, in the user's words (DiffRow is formatted by human-text.ts). */
export const rowText = (d: DiffRow): string =>
  d.change === "changed"
    ? t("diff.inline", { object: d.object, field: d.field, before: d.before, after: d.after })
    : `${d.change === "added" ? "+" : "−"} ${d.object}${contentsText(d.contents)}`;

/** ": Assembly · Servers 2 → 3, Assembly operators · Capacity 2 → 3", or nothing. */
const contentsText = (contents: readonly DiffContent[]): string =>
  contents.length === 0
    ? ""
    : `: ${contents
        .map((c) =>
          c.before === null
            ? `${c.field} ${c.after}`
            : t("diff.change", { field: c.field, before: c.before, after: c.after }),
        )
        .join(", ")}`;

/**
 * The changes of a toast in one line, up to `limit` of them across its distinct proposals:
 * "Cutting · Servers 1 → 3; Inspection · Servers 1 → 2; 2 more".
 */
export function diffLine(items: readonly AgentActivity[], limit = 3): string {
  const rows = items.flatMap((a) => a.diff);
  const shown = rows.slice(0, limit).map(rowText).join("; ");
  const more = rows.length - limit;
  if (rows.length === 0) return items.map((a) => a.command).join(", ");
  return more > 0 ? `${shown}; ${t("approval.more", { n: more })}` : shown;
}

/** One toast per agent with changes waiting: identical proposals count once, every id is decided. */
export interface ApprovalToast {
  readonly agent: string;
  /** Every pending approval id of this agent, oldest first. */
  readonly ids: readonly string[];
  /** Distinct proposals (same command and same diff merge). */
  readonly distinct: readonly AgentActivity[];
}

const signature = (a: AgentActivity) => `${a.command}\u0000${JSON.stringify(a.diff)}`;

/**
 * What to show for the pending approvals in `activity` (newest first). Nothing while the user is
 * looking at Agent activity: its rows are the primary surface there, and the strip keeps the count.
 */
export function approvalToasts(
  activity: readonly AgentActivity[],
  feedVisible: boolean,
): ApprovalToast[] {
  if (feedVisible) return [];
  const byAgent = new Map<string, { ids: string[]; distinct: Map<string, AgentActivity> }>();
  for (const a of [...pendingApprovals(activity).items].reverse()) {
    const entry = byAgent.get(a.agent) ?? {
      ids: [] as string[],
      distinct: new Map<string, AgentActivity>(),
    };
    entry.ids.push(a.id);
    if (!entry.distinct.has(signature(a))) entry.distinct.set(signature(a), a);
    byAgent.set(a.agent, entry);
  }
  return [...byAgent].map(([agent, e]) => ({
    agent,
    ids: e.ids,
    distinct: [...e.distinct.values()],
  }));
}

export function approvalTitle(toast: ApprovalToast): string {
  // Every id is a decision: the same count as the chip, the strip and the bar.
  return t("approval.titleChanges", { agent: toast.agent, count: toast.ids.length });
}

const feedVisible = () => {
  const ui = useUi.getState();
  return ui.dockTab === "agent" && !panelCollapsed(ui.panels, "dock");
};

/** Opens Agent activity, where each change can be inspected, accepted or rejected. */
const review = () => {
  useUi.getState().setDockTab("agent");
};

/**
 * Raises one dashed toast per agent that waits on the user, with Review and Reject all. Toasts
 * go away when the approvals resolve anywhere, and are dismissed while Agent activity is open.
 */
export function wireApprovalToasts(source: WorkspaceSource): () => void {
  const agents = source.agents;
  if (agents === null) return () => {};
  const open = new Map<string, { key: string; dismiss: () => void }>();
  let activity: readonly AgentActivity[] = [];
  void source.getAgentActivity().catch(() => null);
  const sync = () => {
    const wanted = new Map(approvalToasts(activity, feedVisible()).map((x) => [x.agent, x]));
    for (const [agent, shown] of open) {
      const next = wanted.get(agent);
      if (next !== undefined && toastKey(next) === shown.key) continue;
      shown.dismiss();
      open.delete(agent);
    }
    for (const [agent, toast] of wanted) {
      if (open.has(agent)) continue;
      open.set(agent, { key: toastKey(toast), dismiss: show(agents, toast) });
    }
  };
  const conflicts = newConflicts();
  const offActivity = agents.subscribeActivity((next) => {
    activity = next;
    sync();
    for (const a of conflicts(next)) {
      showToast({
        id: `conflict-${a.id}`,
        title: t("approval.conflictTitle", { agent: a.agent }),
        description: t("agentFeed.conflictHint"),
        actions: [
          { label: t("approval.review"), handle: `approval:conflict:${a.id}`, onSelect: review },
        ],
      });
    }
  });
  const offUi = useUi.subscribe(sync);
  return () => {
    offActivity();
    offUi();
  };
}

const toastKey = (x: ApprovalToast) => x.ids.join(",");

/**
 * The out-of-date changes that arrived since the last call: an accepted proposal the model had
 * moved past. The first call only records what is already there, so history is never re-announced.
 */
export function newConflicts(): (activity: readonly AgentActivity[]) => AgentActivity[] {
  let seen: Set<string> | null = null;
  return (activity) => {
    const conflicts = activity.filter((a) => a.status === "conflict");
    const fresh = seen === null ? [] : conflicts.filter((a) => !seen?.has(a.id));
    seen = new Set(conflicts.map((a) => a.id));
    return fresh;
  };
}

/**
 * The toast's choices, as the feed row offers them: Accept (the primary), Reject and Review.
 * Accept goes through `decide`, which asks for the desktop presence proof first, exactly as in
 * the feed; a toast is never a shortcut around it.
 */
export function approvalChoices(
  agents: AgentAccess,
  toast: ApprovalToast,
  open: () => void,
  failed: (err: unknown, decision: "accept" | "reject") => void,
): readonly [ToastAction, ToastAction, ToastAction] {
  const one = toast.ids.length === 1;
  const decide = (decision: "accept" | "reject") => () =>
    void agents.decide(toast.ids, decision).catch((err: unknown) => failed(err, decision));
  return [
    {
      label: one ? t("agentFeed.accept") : t("activity.acceptAll"),
      handle: `approval:accept:${toast.agent}`,
      onSelect: decide("accept"),
    },
    {
      label: one ? t("agentFeed.reject") : t("activity.rejectAll"),
      handle: `approval:reject:${toast.agent}`,
      onSelect: decide("reject"),
    },
    { label: t("approval.review"), handle: `approval:review:${toast.agent}`, onSelect: open },
  ];
}

function show(agents: AgentAccess, toast: ApprovalToast): () => void {
  const [first] = toast.distinct;
  return showToast({
    id: `approval-${toast.agent}`,
    title: approvalTitle(toast),
    ...(first === undefined ? {} : { description: diffLine(toast.distinct) }),
    pending: true,
    actions: approvalChoices(agents, toast, review, (err, decision) =>
      showToast(
        agentFailure(
          err,
          t(decision === "accept" ? "agentFeed.acceptFailed" : "agentFeed.rejectFailed"),
          t("agentFeed.failedHint"),
        ),
      ),
    ),
  });
}
