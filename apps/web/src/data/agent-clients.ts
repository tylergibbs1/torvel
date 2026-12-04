/**
 * Agent clients `torvel mcp setup <client>` can configure. Plain data: the CLI test checks this
 * list against the CLI's own, so the app never offers a client the CLI does not know.
 */
export const AGENT_CLIENTS = ["claude-code", "claude-desktop", "cursor", "codex"] as const;
export type AgentClient = (typeof AGENT_CLIENTS)[number];
