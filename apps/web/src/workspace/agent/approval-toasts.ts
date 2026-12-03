import { showToast } from "@unbuilt/ui";
import type { WorkspaceSource } from "../../data/source.ts";
import type { AgentActivity } from "../../data/types.ts";
import { t } from "../../locales/t.ts";

/** Diff rows as one line for a toast: "Assembly.capacity 2 → 3; …". */
export function diffLine(a: AgentActivity, limit = 3): string {
  const shown = a.diff
    .slice(0, limit)
    .map((d) => `${d.object}.${d.field} ${d.before} → ${d.after}`)
    .join("; ");
  const more = a.diff.length - limit;
  return more > 0 ? `${shown}; ${t("approval.more", { n: more })}` : shown || a.summary;
}

/**
 * Raises a toast for every approval an agent waits on, with Accept and Reject,
 * and takes it down when the approval is resolved anywhere (here, in Agent
 * activity, or by timeout).
 */
export function wireApprovalToasts(source: WorkspaceSource): () => void {
  const agents = source.agents;
  if (agents === null) return () => {};
  const open = new Map<string, () => void>();
  void source.getAgentActivity().catch(() => null);
  return agents.subscribeActivity((activity) => {
    const pending = new Map(activity.filter((a) => a.status === "proposed").map((a) => [a.id, a]));
    for (const [id, dismiss] of open) {
      if (pending.has(id)) continue;
      dismiss();
      open.delete(id);
    }
    for (const [id, a] of pending) {
      if (open.has(id)) continue;
      const fail = (err: unknown) => {
        console.error(err);
        showToast({ title: t("agentFeed.acceptFailed"), description: t("agentFeed.failedHint") });
      };
      open.set(
        id,
        showToast({
          id: `approval-${id}`,
          title: t("approval.title", { agent: a.agent, command: a.command }),
          description: diffLine(a),
          persistent: true,
          actions: [
            {
              label: t("agentFeed.accept"),
              handle: `approval:accept:${id}`,
              onSelect: () => void agents.accept(id).catch(fail),
            },
            {
              label: t("agentFeed.reject"),
              handle: `approval:reject:${id}`,
              onSelect: () => void agents.reject(id).catch(fail),
            },
          ],
        }),
      );
    }
  });
}
