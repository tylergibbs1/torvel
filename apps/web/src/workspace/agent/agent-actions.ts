import type { AgentAccess, AgentToken } from "../../data/source.ts";
import type { AgentActivity } from "../../data/types.ts";
import { t } from "../../locales/t.ts";
import { isPending, pendingApprovals } from "./pending.ts";

/** What the user can do about one activity item; nothing when agents are offline. */
export type ActivityAction =
  | { kind: "decide"; accept: () => Promise<void>; reject: () => Promise<void> }
  | { kind: "undo"; undo: () => Promise<void> }
  | { kind: "none" };

export function actionFor(agents: AgentAccess | null, a: AgentActivity): ActivityAction {
  if (agents === null) return { kind: "none" };
  if (isPending(a)) {
    return { kind: "decide", accept: () => agents.accept(a.id), reject: () => agents.reject(a.id) };
  }
  const revision = a.revision;
  if (a.status === "applied" && revision !== null) {
    return { kind: "undo", undo: () => agents.revert(revision) };
  }
  return { kind: "none" };
}

/** Undo for a row of settled commands: every edit it can still revert, newest first. */
export function undoAll(agents: AgentAccess | null, items: readonly AgentActivity[]) {
  const revisions = items.flatMap((a) =>
    a.status === "applied" && a.revision !== null ? [a.revision] : [],
  );
  if (agents === null || revisions.length === 0) return null;
  return {
    count: revisions.length,
    run: async () => {
      for (const r of [...revisions].sort((a, b) => b - a)) await agents.revert(r);
    },
  };
}

/** Accepts or rejects every waiting approval, oldest first, behind one presence prompt. */
export function decideAll(
  agents: AgentAccess,
  pending: readonly AgentActivity[],
  decision: "accept" | "reject",
): Promise<void> {
  return agents.decide(
    [...pending].reverse().map((a) => a.id),
    decision,
  );
}

/**
 * The toolbar chip, from live state: who can connect and what waits on the user. Scopes live in
 * the Agent access popover, not here. Re-derived on every token and activity change, so a
 * revoke or a new proposal shows at once.
 */
export function agentChip(
  agents: AgentAccess | null,
  tokens: readonly AgentToken[],
  activity: readonly AgentActivity[],
): string {
  if (agents === null) return t("agent.chipOffline");
  const waiting = pendingApprovals(activity);
  const [onlyWaiter] = waiting.agents;
  if (waiting.count > 0 && waiting.agents.length === 1 && onlyWaiter !== undefined) {
    return t("agent.chipWaiting", { name: onlyWaiter, n: waiting.count });
  }
  if (waiting.count > 0) return t("agent.chipWaitingMany", { count: waiting.count });
  const [only] = tokens;
  if (only === undefined) return t("agent.chipNone");
  if (tokens.length === 1) return t("agent.chipOne", { name: only.name });
  return t("agent.chipMany", { count: tokens.length });
}

/** The user cancelled the OS presence prompt (Touch ID, Windows Hello): nothing changed. */
export function notConfirmed(err: unknown): boolean {
  return err instanceof Error && (err as { code?: unknown }).code === "presence_required";
}

/** The toast for a failed agent action: a cancelled presence prompt is not an error. */
export function agentFailure(
  err: unknown,
  title: string,
  description: string,
): { title: string; description: string } {
  if (notConfirmed(err)) {
    return { title: t("agent.notConfirmed"), description: t("agent.notConfirmedHint") };
  }
  console.error(err);
  return { title, description };
}
