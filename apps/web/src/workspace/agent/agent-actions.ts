import type { AgentAccess, AgentToken } from "../../data/source.ts";
import type { AgentActivity, McpScope } from "../../data/types.ts";
import { t } from "../../locales/t.ts";

/** What the user can do about one activity item; nothing when agents are offline. */
export type ActivityAction =
  | { kind: "decide"; accept: () => Promise<void>; reject: () => Promise<void> }
  | { kind: "undo"; undo: () => Promise<void> }
  | { kind: "none" };

export function actionFor(agents: AgentAccess | null, a: AgentActivity): ActivityAction {
  if (agents === null) return { kind: "none" };
  if (a.status === "proposed") {
    return { kind: "decide", accept: () => agents.accept(a.id), reject: () => agents.reject(a.id) };
  }
  const revision = a.revision;
  if (a.status === "applied" && revision !== null) {
    return { kind: "undo", undo: () => agents.revert(revision) };
  }
  return { kind: "none" };
}

const SCOPE_ORDER: readonly McpScope[] = ["read", "write", "run", "export"];

/** What one token may do, as the chip and the list show it: "read · write (approval)". */
export function scopeSummary(token: AgentToken): string {
  return SCOPE_ORDER.filter((s) => token.granted.includes(s))
    .map((s) => (token.requireApproval.includes(s) ? t("agent.withApproval", { scope: s }) : s))
    .join(" · ");
}

/** The toolbar chip: the real access agents have, never a fixed claim. */
export function agentChip(agents: AgentAccess | null, tokens: readonly AgentToken[]): string {
  if (agents === null) return t("agent.chipOffline");
  const [only] = tokens;
  if (only === undefined) return t("agent.chipNone");
  if (tokens.length === 1)
    return t("agent.chipOne", { name: only.name, scopes: scopeSummary(only) });
  return t("agent.chipMany", { n: tokens.length });
}
