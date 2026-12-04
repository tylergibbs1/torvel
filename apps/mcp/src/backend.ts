import {
  type CatalogEntry,
  type CommandResult,
  mcpActor,
  SCOPES,
  type Scope,
  type Session,
} from "@torvel/commands";
import { ResponseEnvelope } from "@torvel/contracts";
import { z } from "zod";

/** Runs commands for one connected agent, under that agent's identity. */
export interface CommandCaller {
  call(command: string, input: unknown): Promise<CommandResult>;
}

/** Where MCP tool calls go: an in-process session, or a running Torvel server. */
export interface CommandBackend {
  /**
   * The caller for the connected MCP client. A local session acts as
   * `mcp:<clientName>`; a remote server ignores the name and derives the
   * identity from the agent token.
   */
  forClient(clientName: string | undefined): CommandCaller;
  /** One line for the server instructions: where calls go and whether a person is watching. */
  describe(): string;
  close(): Promise<void>;
}

export function localBackend(session: Session): CommandBackend {
  return {
    forClient: (clientName) => {
      const actor = mcpActor(clientName);
      return { call: (command, input) => session.dispatch(command, input, actor) };
    },
    describe: () =>
      "Backend: a local session of this server's own (nobody is watching; the Torvel app does not show these edits).",
    close: () => session.dispose(),
  };
}

/**
 * Drives the session of a running server (e.g. the open GUI), so agent edits
 * show up live. The agent token decides who the agent is and what it may do.
 */
export function remoteBackend(url: string, token: string): CommandBackend {
  let next = 0;
  const caller: CommandCaller = {
    async call(command, input) {
      const res = await fetch(new URL("/rpc", url), {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ id: ++next, command, input }),
      }).catch((err: unknown) => {
        throw new Error(`Cannot reach the Torvel server at ${url}: ${String(err)}`);
      });
      const parsed = ResponseEnvelope.safeParse(await res.json().catch(() => null));
      if (!parsed.success) {
        return {
          ok: false,
          error: { code: "internal", message: `Bad response from server (HTTP ${res.status})` },
        };
      }
      const r = parsed.data;
      return r.ok ? { ok: true, output: r.output } : { ok: false, error: r.error };
    },
  };
  return {
    forClient: () => caller,
    describe: () =>
      `Backend: connected to the Torvel app's server at ${url} (the user sees your edits live and may be editing too).`,
    close: async () => {},
  };
}

const Identity = z.object({
  actor: z.string(),
  granted: z.array(z.enum(SCOPES)),
  requireApproval: z.array(z.enum(SCOPES)),
});

export interface AgentIdentity {
  readonly actor: string;
  readonly granted: ReadonlySet<Scope>;
  readonly requireApproval: ReadonlySet<Scope>;
}

/**
 * Who the session says this caller is and which scopes it holds. Fails for a
 * credential that is not an agent's (e.g. the GUI's own token).
 */
export async function fetchIdentity(caller: CommandCaller): Promise<AgentIdentity> {
  const r = await caller.call("session.whoami", {});
  if (!r.ok) throw new Error(`Could not identify this agent: ${r.error.message}`);
  const id = Identity.parse(r.output);
  if (!id.actor.startsWith("mcp:")) {
    throw new Error(
      `This credential acts as "${id.actor}", not as an agent. Create an agent token (agent.create_token in the app) and pass that to --token.`,
    );
  }
  return {
    actor: id.actor,
    granted: new Set(id.granted),
    requireApproval: new Set(id.requireApproval),
  };
}

export async function fetchCatalog(caller: CommandCaller): Promise<CatalogEntry[]> {
  const r = await caller.call("catalog.list", { responseFormat: "detailed" });
  if (!r.ok) throw new Error(`Could not load the command catalog: ${r.error.message}`);
  return (r.output as { commands: CatalogEntry[] }).commands;
}
