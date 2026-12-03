import { createHash, randomBytes } from "node:crypto";
import { UnbuiltError } from "@unbuilt/contracts";
import { z } from "zod";
import type { Actor } from "./actor.ts";
import type { AgentTokenInfo } from "./agent-info.ts";
import { type PermissionPolicy, policyToWire } from "./scope.ts";

export type AgentActor = Extract<Actor, { kind: "mcp" }>;

/** An agent identity bound to a bearer token: who it is and what it may do. */
export interface AgentCredential {
  readonly actor: AgentActor;
  readonly policy: PermissionPolicy;
  readonly createdAt: string;
}

export const AgentName = z
  .string()
  .regex(/^[A-Za-z0-9._-]{1,64}$/, "Agent names use letters, digits, '.', '_' and '-' (1-64)");

export { AgentTokenInfo } from "./agent-info.ts";

const digest = (token: string) => createHash("sha256").update(token).digest("hex");

/**
 * Agent tokens issued by the GUI. Identity and scopes come from the token the
 * caller presents, never from what the caller says about itself. Only token
 * digests are kept, so lookup time does not depend on how much of a guess
 * matches.
 */
export class AgentTokens {
  private readonly byDigest = new Map<string, AgentCredential>();

  issue(name: string, policy: PermissionPolicy): { token: string; credential: AgentCredential } {
    if (this.byName(name) !== undefined) {
      throw new UnbuiltError(
        "conflict",
        `An agent token named "${name}" already exists; revoke it first or pick another name.`,
      );
    }
    const token = `ubt_agent_${randomBytes(32).toString("base64url")}`;
    const credential: AgentCredential = {
      actor: { kind: "mcp", client: name },
      policy,
      createdAt: new Date().toISOString(),
    };
    this.byDigest.set(digest(token), credential);
    return { token, credential };
  }

  /** The credential a presented token stands for, or null. */
  resolve(token: string): AgentCredential | null {
    return this.byDigest.get(digest(token)) ?? null;
  }

  /** The token-bound policy of an agent, or null for agents without a token. */
  policyOf(actor: AgentActor): PermissionPolicy | null {
    return this.byName(actor.client)?.[1].policy ?? null;
  }

  revoke(name: string): void {
    const found = this.byName(name);
    if (found === undefined) throw new UnbuiltError("not_found", `No agent token "${name}"`);
    this.byDigest.delete(found[0]);
  }

  list(): AgentTokenInfo[] {
    return [...this.byDigest.values()].map(info);
  }

  private byName(name: string): [string, AgentCredential] | undefined {
    return [...this.byDigest].find(([, c]) => c.actor.client === name);
  }
}

export function info(c: AgentCredential): AgentTokenInfo {
  return {
    name: c.actor.client,
    actor: `mcp:${c.actor.client}`,
    ...policyToWire(c.policy),
    createdAt: c.createdAt,
  };
}
