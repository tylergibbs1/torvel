import type { ViewCaptureRequest, ViewCaptureResult } from "@torvel/commands/wire";
import type { AgentClient } from "../agent-clients.ts";
import { type ModelNames, NO_NAMES } from "../human-text.ts";
import type { Presence, PresenceRequest } from "../presence.ts";
import type { AgentAccess, AgentToken, PublishedWorkspace, Unsubscribe } from "../source.ts";
import type { AgentActivity, McpScope } from "../types.ts";
import {
  activityFeed,
  fromApproval,
  fromAudit,
  isAgentEntry,
  markReverted,
  revertedRevision,
} from "./activity.ts";
import { type ServerClient, ServerError } from "./client.ts";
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
  readonly presence: Presence;
  private readonly activity = new Latest<readonly AgentActivity[]>([]);
  private readonly tokens = new Latest<readonly AgentToken[]>([]);
  private tokensLoaded = false;
  /** Approvals with a decision on its way to the server. */
  private readonly deciding = new Set<string>();

  /** The model's names as the GUI knows them now, so diffs read in the user's words. */
  private readonly names: () => ModelNames;

  constructor(
    client: ServerClient,
    serverUrl: string,
    presence: Presence,
    names: () => ModelNames = () => NO_NAMES,
  ) {
    this.client = client;
    this.serverUrl = serverUrl;
    this.presence = presence;
    this.names = names;
    client.on("audit.appended", (e) => {
      const reverted = revertedRevision(e.entry);
      if (reverted !== null) this.activity.emit(markReverted(this.activity.current, reverted));
      if (isAgentEntry(e.entry))
        this.activity.emit([fromAudit(e.entry, this.names()), ...this.activity.current]);
      // Tokens change from any window or the CLI too; follow them so the chip never goes stale.
      if (this.tokensLoaded && e.entry.ok && e.entry.command.startsWith("agent.")) {
        void this.reloadTokens().catch(() => null);
      }
    });
    client.on("approval.pending", (e) => {
      this.activity.emit([fromApproval(e.approval, this.names()), ...this.activity.current]);
    });
    client.on("approval.resolved", (e) => {
      this.activity.emit(this.activity.current.filter((a) => a.id !== e.id));
    });
    // Pushes made while the socket was down are lost: a reconnect reloads the whole feed, so an
    // approval raised or settled during the outage shows as it is now.
    let link: "first-connect" | "open" | "down" = "first-connect";
    client.onState((state) => {
      if (state === "open" && link === "down") void this.load().catch(() => null);
      if (state === "open") link = "open";
      else if (link === "open") link = "down";
    });
  }

  /** Reloads the whole feed from the server's audit log and pending approvals. */
  async load(): Promise<readonly AgentActivity[]> {
    const [audit, approvals] = await Promise.all([
      this.client.call("audit.list", { limit: 200 }),
      this.client.call("approval.list", {}),
    ]);
    this.activity.emit(activityFeed(audit.entries, approvals.approvals, this.names()));
    return this.activity.current;
  }

  subscribeActivity(listener: (activity: readonly AgentActivity[]) => void): Unsubscribe {
    return this.activity.subscribe(listener);
  }

  accept(approvalId: string): Promise<void> {
    return this.decide([approvalId], "accept");
  }

  reject(approvalId: string): Promise<void> {
    return this.decide([approvalId], "reject");
  }

  /** One presence prompt for every id, then one call per id, oldest first as given. */
  /**
   * Decides `ids`. An approval already being decided (from the feed, Accept all or a toast) is
   * left to that decision: each approval is sent once, never twice.
   */
  async decide(ids: readonly string[], decision: "accept" | "reject"): Promise<void> {
    const mine = ids.filter((id) => !this.deciding.has(id));
    if (mine.length === 0) return;
    for (const id of mine) this.deciding.add(id);
    try {
      const command = decision === "accept" ? "approval.accept" : "approval.reject";
      const proofs = await this.confirm({ action: command, ids: mine });
      for (const [i, id] of mine.entries()) {
        const presence = proofs[i];
        await this.client.call(command, { id }, presence === undefined ? {} : { presence });
      }
    } finally {
      for (const id of mine) this.deciding.delete(id);
    }
  }

  async confirmPresence(request: PresenceRequest): Promise<void> {
    await this.confirm(request);
  }

  /** The proofs for `request`; throws `presence_required` when the user cancels the OS prompt. */
  private async confirm(request: PresenceRequest): Promise<readonly string[]> {
    const r = await this.presence.require(request);
    if (!r.ok) throw new ServerError("presence_required", "The user did not confirm it was them.");
    return r.proofs;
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
    const [presence] = await this.confirm({ action: "agent.create_token" });
    const out = await this.client.call(
      "agent.create_token",
      { name, scopes, requireApproval },
      presence === undefined ? {} : { presence },
    );
    await this.reloadTokens();
    return { token: out.token, agent: toToken(out.agent) };
  }

  async revokeToken(name: string): Promise<void> {
    await this.client.call("agent.revoke_token", { name });
    await this.reloadTokens();
  }

  publishWorkspace(state: PublishedWorkspace): void {
    void this.client
      .call("workspace.publish", {
        workspace: { ...state, selection: [...state.selection], panels: [...state.panels] },
      })
      .catch(() => null);
  }

  serveViewCaptures(
    render: (request: ViewCaptureRequest) => Promise<ViewCaptureResult>,
  ): Unsubscribe {
    return this.client.on("view.capture_requested", (e) => {
      void render(e.request)
        .catch(
          (err: unknown): ViewCaptureResult => ({
            ok: false,
            message: (err instanceof Error ? err.message : String(err)).slice(0, 500),
          }),
        )
        .then((result) =>
          this.client.call("view.capture_reply", { requestId: e.requestId, result }),
        )
        // Another window answered first, or the request timed out: nothing is waiting any more.
        .catch(() => null);
    });
  }

  connectCommand(token: string, client?: AgentClient): string {
    return client === undefined
      ? `torvel mcp --connect ${this.serverUrl} --token ${token}`
      : `torvel mcp setup ${client} --connect ${this.serverUrl} --token ${token}`;
  }

  private async reloadTokens(): Promise<void> {
    const out = await this.client.call("agent.list_tokens", {});
    this.tokens.emit(out.agents.map(toToken));
  }
}
