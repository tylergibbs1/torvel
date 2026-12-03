import { readFile } from "node:fs/promises";
import { Distribution, TimeUnit, UnbuiltError } from "@unbuilt/contracts";
import {
  importArrivalScheduleCsv,
  importEmpiricalCsv,
  interarrivalFromSchedule,
} from "@unbuilt/persistence";
import { z } from "zod";
import { PendingApproval } from "../approvals.ts";
import { AuditEntry } from "../audit.ts";
import { CatalogEntry, catalogEntry } from "../catalog.ts";
import { defineCommand } from "../command.ts";
import { PermissionPolicyWire, policy, policyToWire } from "../scope.ts";

export const catalogList = defineCommand({
  name: "catalog.list",
  title: "Command catalog",
  use: "Use to discover every command with its input and output schema.",
  description:
    "Every command with its scope, JSON Schemas for input and output, examples, GUI metadata and whether it can run right now. Use it to discover what you can do.",
  scope: "read",
  ui: { label: "Command Catalog", icon: "book-open" },
  input: { name: z.string().optional().describe("Only this command.") },
  output: z.object({ commands: z.array(CatalogEntry) }).strict(),
  examples: [
    { title: "All commands", input: {} },
    { title: "One command", input: { name: "model.apply" } },
  ],
  handler: (input, { session }) => {
    const commands = session.commands.filter(
      (c) => input.name === undefined || c.name === input.name,
    );
    if (input.name !== undefined && commands.length === 0) {
      throw new UnbuiltError("unknown_command", `Unknown command "${input.name}"`);
    }
    return { commands: commands.map((c) => catalogEntry(c, session)) };
  },
});

export const auditList = defineCommand({
  name: "audit.list",
  title: "Audit log",
  use: "Use to review who changed what, for example after an agent made edits.",
  description:
    "Recent commands with who issued them (gui, cli, mcp:<client>), input, outcome, revisions and diff.",
  scope: "read",
  ui: { label: "Agent Activity", icon: "scroll-text" },
  input: { limit: z.number().int().min(1).max(1000).default(100) },
  output: z.object({ entries: z.array(AuditEntry) }).strict(),
  examples: [{ title: "Last 20", input: { limit: 20 } }],
  handler: (input, { session }) => ({ entries: session.audit.list(input.limit) }),
});

export const approvalList = defineCommand({
  name: "approval.list",
  title: "Pending approvals",
  use: "Use from the GUI to review agent commands waiting for a decision.",
  description: "Agent commands waiting for the user's decision, with a preview diff.",
  scope: "read",
  ui: { label: "Pending Approvals", icon: "inbox" },
  input: {},
  output: z.object({ approvals: z.array(PendingApproval) }).strict(),
  examples: [{ title: "List", input: {} }],
  handler: (_input, { session }) => ({ approvals: session.approvals.list() }),
});

const Decision = z.object({ approval: PendingApproval }).strict();

export const approvalAccept = defineCommand({
  name: "approval.accept",
  title: "Accept agent change",
  use: "Use from the GUI to let a pending agent command run.",
  description: "Lets a pending agent command run. GUI only.",
  scope: "write",
  actors: ["gui"],
  ui: { label: "Accept", icon: "check" },
  input: { id: z.string() },
  output: Decision,
  examples: [{ title: "Accept", input: { id: "approval_1" } }],
  handler: (input, { session }) => ({ approval: session.approvals.decide(input.id, "accepted") }),
});

export const approvalReject = defineCommand({
  name: "approval.reject",
  title: "Reject agent change",
  use: "Use from the GUI to refuse a pending agent command.",
  description: "Refuses a pending agent command; the agent gets approval_rejected. GUI only.",
  scope: "write",
  actors: ["gui"],
  ui: { label: "Reject", icon: "x" },
  input: { id: z.string(), reason: z.string().max(500).optional() },
  output: Decision,
  examples: [{ title: "Reject", input: { id: "approval_1", reason: "Keep one assembler" } }],
  handler: (input, { session }) => ({
    approval: session.approvals.decide(input.id, "rejected", input.reason),
  }),
});

export const permissionsGet = defineCommand({
  name: "permissions.get",
  title: "Agent permissions",
  use: "Use to check which scopes local MCP agents have by default.",
  description:
    "Default scopes for MCP agents without an agent token (local stdio sessions) and which need the user's approval. Token agents use their token's scopes (agent.list_tokens). read is always granted.",
  scope: "read",
  ui: { label: "Agent Permissions", icon: "shield" },
  input: {},
  output: PermissionPolicyWire,
  examples: [{ title: "Show", input: {} }],
  handler: (_input, { session }) => policyToWire(session.agentPolicy),
});

export const permissionsSet = defineCommand({
  name: "permissions.set",
  title: "Set agent permissions",
  use: "Use from the GUI to change the default scopes of local MCP agents.",
  description:
    "Sets the default scopes for MCP agents without an agent token, optionally requiring approval per call. GUI only.",
  scope: "write",
  actors: ["gui"],
  ui: { label: "Set Agent Permissions", icon: "shield" },
  input: PermissionPolicyWire.shape,
  output: PermissionPolicyWire,
  examples: [
    {
      title: "Let agents run and edit with approval",
      input: { granted: ["read", "write", "run"], requireApproval: ["write"] },
    },
  ],
  handler: (input, { session }) => {
    session.agentPolicy = policy(input.granted, input.requireApproval);
    return policyToWire(session.agentPolicy);
  },
});

export const dataImportCsv = defineCommand({
  name: "data.import_csv",
  title: "Import CSV data",
  use: "Use when the user has measured data (cycle times, arrival logs) in a CSV file to turn into a distribution.",
  description:
    'Reads a CSV file into a distribution you can set with model.apply set_parameter. kind "empirical": columns value[,weight]. kind "arrivals": columns time[,quantity] of an arrival schedule, turned into an empirical interarrival distribution (order and time-of-day effects are lost).',
  scope: "read",
  ui: { label: "Import CSV", icon: "file-spreadsheet" },
  input: {
    path: z.string().min(1),
    kind: z.enum(["empirical", "arrivals"]),
    unit: TimeUnit,
  },
  output: z.object({ distribution: Distribution, rows: z.number().int() }).strict(),
  examples: [
    {
      title: "Measured cycle times",
      input: { path: "./data/cutting.csv", kind: "empirical", unit: "s" },
    },
  ],
  handler: async (input, { session, actor }) => {
    const path = session.resolvePath(actor, input.path);
    const text = await readFile(path, "utf8").catch(() => {
      throw new UnbuiltError("not_found", `Cannot read ${path}`);
    });
    if (input.kind === "empirical") {
      const distribution = importEmpiricalCsv(text, { unit: input.unit });
      return {
        distribution,
        rows: distribution.kind === "empirical" ? distribution.values.length : 0,
      };
    }
    const schedule = importArrivalScheduleCsv(text, { unit: input.unit });
    return { distribution: interarrivalFromSchedule(schedule), rows: schedule.arrivals.length };
  },
});
