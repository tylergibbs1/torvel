import { z } from "zod";
import { actorLabel } from "../actor.ts";
import { defineCommand } from "../command.ts";
import { AgentName, AgentTokenInfo, info } from "../credentials.ts";
import { policy, policyToWire, Scope } from "../scope.ts";

export const agentCreateToken = defineCommand({
  name: "agent.create_token",
  title: "Create agent token",
  use: "Use from the GUI when the user wants to connect an external agent with limited scopes.",
  description:
    "Issues a bearer token for an external agent. Requests made with it act as mcp:<name> with exactly these scopes (read is always included); what the request claims about its actor is ignored. Pass the token to `unbuilt mcp --connect <url> --token <token>`. It is shown once. GUI only.",
  scope: "write",
  actors: ["gui"],
  ui: { label: "Create Agent Token", icon: "key-round" },
  input: {
    name: AgentName.describe("Agent name; requests are audited as mcp:<name>."),
    scopes: z.array(Scope).max(4).describe("Scopes granted to the token."),
    requireApproval: z
      .array(Scope)
      .max(4)
      .default(["write"])
      .describe("Granted scopes that still need the user's approval per call."),
  },
  output: z.object({ token: z.string(), agent: AgentTokenInfo }).strict(),
  examples: [
    {
      title: "Let an assistant edit with approval and run simulations",
      input: { name: "claude", scopes: ["write", "run"], requireApproval: ["write"] },
    },
  ],
  handler: (input, { session }) => {
    const { token, credential } = session.agentTokens.issue(
      input.name,
      policy(input.scopes, input.requireApproval),
    );
    return { token, agent: info(credential) };
  },
});

export const agentListTokens = defineCommand({
  name: "agent.list_tokens",
  title: "Agent tokens",
  use: "Use from the GUI to review which agents can connect and with which scopes.",
  description:
    "Agent tokens issued in this session, with their scopes (never the secrets). GUI only.",
  scope: "read",
  actors: ["gui"],
  ui: { label: "Agent Tokens", icon: "key-round" },
  input: {},
  output: z.object({ agents: z.array(AgentTokenInfo) }).strict(),
  examples: [{ title: "List", input: {} }],
  handler: (_input, { session }) => ({ agents: session.agentTokens.list() }),
});

export const agentRevokeToken = defineCommand({
  name: "agent.revoke_token",
  title: "Revoke agent token",
  use: "Use from the GUI to cut off an agent's access immediately.",
  description:
    "Invalidates an agent token at once; later requests with it are unauthorized. GUI only.",
  scope: "write",
  actors: ["gui"],
  ui: { label: "Revoke Agent Token", icon: "key-round" },
  input: { name: AgentName },
  output: z.object({ revoked: z.string() }).strict(),
  examples: [{ title: "Revoke", input: { name: "claude" } }],
  handler: (input, { session }) => {
    session.agentTokens.revoke(input.name);
    return { revoked: input.name };
  },
});

export const sessionWhoami = defineCommand({
  name: "session.whoami",
  title: "Who am I",
  use: "Use at the start of a session to learn your identity and granted scopes.",
  description:
    "The caller's identity as the session sees it (gui, cli or mcp:<name>) and the scopes it holds. Call it first to learn which tools will succeed without asking the user.",
  scope: "read",
  ui: { label: "Who Am I", icon: "user-round" },
  input: {},
  output: z
    .object({ actor: z.string(), granted: z.array(Scope), requireApproval: z.array(Scope) })
    .strict(),
  examples: [{ title: "Identity and scopes", input: {} }],
  handler: (_input, { session, actor }) => ({
    actor: actorLabel(actor),
    ...policyToWire(session.policyFor(actor)),
  }),
});
