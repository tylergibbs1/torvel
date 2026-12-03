import type { AgentAccess, AgentToken, Unsubscribe } from "../source.ts";
import type { AgentActivity, McpScope } from "../types.ts";
import {
  activityFeed,
  fromApproval,
  fromAudit,
  isAgentEntry,
  markReverted,
  revertedRevision,
} from "./activity.ts";
import type { ServerClient } from "./client.ts";
import { Latest } from "./emitter.ts";
import type { AgentTokenInfo } from "./protocol.ts";

const toToken = (a: AgentTokenInfo): AgentToken => ({
  name: a.name,
  granted: a.granted,
  requireApproval: a.requireApproval,
  createdAt: a.createdAt,
});

/**
 * Agents as the GUI sees them on the server: live activity from pushed audit
 * and approval events, tokens, and per-transaction undo. A revert reaches the
 * editor like any other change by someone else: as `revision.changed`.
 */
export class ServerAgentAccess implements AgentAccess {
  private readonly client: ServerClient;
  private readonly serverUrl: string;
  private readonly activity = new Latest<readonly AgentActivity[]>([]);
  private readonly tokens = new Latest<readonly AgentToken[]>([]);
  private tokensLoaded = false;

  constructor(client: ServerClient, serverUrl: string) {
    this.client = client;
    this.serverUrl = serverUrl;
    client.on("audit.appended", (e) => {
      const reverted = revertedRevision(e.entry);
      if (reverted !== null) this.activity.emit(markReverted(this.activity.current, reverted));
      if (isAgentEntry(e.entry)) this.activity.emit([fromAudit(e.entry), ...this.activity.current]);
    });
    client.on("approval.pending", (e) => {
      this.activity.emit([fromApproval(e.approval), ...this.activity.current]);
    });
    client.on("approval.resolved", (e) => {
      this.activity.emit(this.activity.current.filter((a) => a.id !== e.id));
    });
  }

  /** Reloads the whole feed from the server's audit log and pending approvals. */
  async load(): Promise<readonly AgentActivity[]> {
    const [audit, approvals] = await Promise.all([
      this.client.call("audit.list", { limit: 200 }),
      this.client.call("approval.list", {}),
    ]);
    this.activity.emit(activityFeed(audit.entries, approvals.approvals));
    return this.activity.current;
  }

  subscribeActivity(listener: (activity: readonly AgentActivity[]) => void): Unsubscribe {
    return this.activity.subscribe(listener);
  }

  async accept(approvalId: string): Promise<void> {
    await this.client.call("approval.accept", { id: approvalId });
  }

  async reject(approvalId: string): Promise<void> {
    await this.client.call("approval.reject", { id: approvalId });
  }

  async revert(revision: number): Promise<void> {
    // The revert checks the reverted fields themselves; the revision guard only needs to be current.
    const info = await this.client.call("project.info", {});
    await this.client.call("history.revert", { revision, expectedRevision: info.revision });
  }

  subscribeTokens(listener: (tokens: readonly AgentToken[]) => void): Unsubscribe {
    if (!this.tokensLoaded) {
      this.tokensLoaded = true;
      void this.reloadTokens().catch(() => {
        this.tokensLoaded = false;
      });
    }
    return this.tokens.subscribe(listener);
  }

  async createToken(
    name: string,
    scopes: readonly McpScope[],
    requireApproval: readonly McpScope[],
  ): Promise<{ token: string; agent: AgentToken }> {
    const out = await this.client.call("agent.create_token", { name, scopes, requireApproval });
    await this.reloadTokens();
    return { token: out.token, agent: toToken(out.agent) };
  }

  async revokeToken(name: string): Promise<void> {
    await this.client.call("agent.revoke_token", { name });
    await this.reloadTokens();
  }

  connectCommand(token: string): string {
    return `unbuilt mcp --connect ${this.serverUrl} --token ${token}`;
  }

  private async reloadTokens(): Promise<void> {
    const out = await this.client.call("agent.list_tokens", {});
    this.tokens.emit(out.agents.map(toToken));
  }
}
