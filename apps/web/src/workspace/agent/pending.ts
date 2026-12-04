import { useMemo } from "react";
import type { AgentActivity } from "../../data/types.ts";
import { useAgentActivity } from "../../state/agent-store.ts";

/**
 * Approvals waiting on the user, read one way for every surface: the toolbar chip, the strip
 * count, the feed's bar and the toasts. `count` is the number of decisions (every id), so two
 * identical proposals are two changes everywhere. This is the only module that tests for
 * "proposed" (a test fails on any other), which is how the surfaces once disagreed.
 */
export interface PendingApprovals {
  /** Waiting approvals, newest first, as the feed holds them. */
  readonly items: readonly AgentActivity[];
  readonly count: number;
  /** Agents with something waiting, in the order they first asked. */
  readonly agents: readonly string[];
}

export const isPending = (a: AgentActivity): boolean => a.status === "proposed";

export function pendingApprovals(activity: readonly AgentActivity[]): PendingApprovals {
  const items = activity.filter(isPending);
  const agents = [...new Set([...items].reverse().map((a) => a.agent))];
  return { items, count: items.length, agents };
}

/** The waiting approvals, recomputed only when the feed changes. */
export function usePendingApprovals(): PendingApprovals {
  const activity = useAgentActivity();
  return useMemo(() => pendingApprovals(activity), [activity]);
}

/** Blocks a waiting proposal would change: the canvases outline them (UI-ARCHITECTURE §10.3). */
export function pendingBlockIds(activity: readonly AgentActivity[]): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const a of pendingApprovals(activity).items)
    for (const d of a.diff) if (d.subject === "block") ids.add(d.objectId);
  return ids;
}

/** For canvases: the blocks to draw with the dashed `agent-pending` outline. Stable between changes. */
export function usePendingBlockIds(): ReadonlySet<string> {
  const activity = useAgentActivity();
  return useMemo(() => pendingBlockIds(activity), [activity]);
}
