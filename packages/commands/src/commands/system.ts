import { readFile } from "node:fs/promises";
import { Distribution, TimeUnit, TorvelError } from "@torvel/contracts";
import {
  importArrivalScheduleCsv,
  importEmpiricalCsv,
  interarrivalFromSchedule,
} from "@torvel/persistence";
import { z } from "zod";
import { actorLabel } from "../actor.ts";
import { PendingApproval } from "../approvals.ts";
import { AuditCursor, AuditPage, summarizeInput } from "../audit.ts";
import { CatalogEntry, CatalogSummary, catalogEntry, catalogSummary } from "../catalog.ts";
import { kindSchema, opSchema, opSummaries } from "../catalog-split.ts";
import { defineCommand } from "../command.ts";
import { PermissionPolicyWire, policy, policyToWire, widens } from "../scope.ts";
import { unknownCommandMessage, unknownKindMessage } from "../suggest.ts";
import { ResponseFormat } from "./shared.ts";

export const catalogList = defineCommand({
  name: "catalog.list",
  title: "Command catalog",
  use: "Use to discover commands, or with name to read one command's full input and output schema.",
  description:
    "Every command with its scope, effects and whether it can run right now. responseFormat \"detailed\" adds JSON Schemas for input and output, examples and GUI metadata (about 300 kB for all commands, so prefer name). With name, the full entry for that command, with model objects and edits cut short: a command that takes a list of edits (model.apply, model.diff) lists its ops one line each; name with op gives one op's fields and, for an op that takes an object (add_object), every object kind one line each; adding kind gives that kind's fields. kind alone works too.",
  scope: "read",
  ui: { label: "Command Catalog", icon: "book" },
  input: {
    name: z.string().optional().describe('Only this command, e.g. "model.apply".'),
    op: z
      .string()
      .optional()
      .describe('With name: one op of its edit list, e.g. "add_object", with its fields.'),
    kind: z
      .string()
      .optional()
      .describe(
        'One model object kind, e.g. "fleet" or "Service", with its fields; alone or with name and op.',
      ),
    responseFormat: ResponseFormat,
  },
  output: z.union([
    z.object({ commands: z.array(CatalogEntry) }).strict(),
    z.object({ commands: z.array(CatalogSummary) }).strict(),
    z
      .object({
        command: z.string(),
        op: z.string(),
        summary: z.string(),
        inputSchema: z.record(z.string(), z.unknown()),
        kinds: z
          .array(z.object({ kind: z.string(), label: z.string(), summary: z.string() }).strict())
          .optional(),
      })
      .strict(),
    z
      .object({
        command: z.string().optional(),
        op: z.string().optional(),
        kind: z.string(),
        inputSchema: z.record(z.string(), z.unknown()),
      })
      .strict(),
  ]),
  examples: [
    { title: "All commands, concise", input: { responseFormat: "concise" } },
    { title: "One command with schemas", input: { name: "model.apply" } },
    { title: "One edit op's fields", input: { name: "model.apply", op: "add_object" } },
    { title: "One object kind's fields", input: { kind: "fleet" } },
    {
      title: "The kinds an op takes, then one",
      input: { name: "model.apply", op: "add_object", kind: "tank" },
    },
  ],
  agentDefaults: { responseFormat: "concise" },
  handler: (input, { session }) => {
    if (input.kind !== undefined && input.op === undefined) {
      const one = kindSchema(input.kind);
      if (one === null) throw new TorvelError("invalid_input", unknownKindMessage(input.kind));
      return one;
    }
    const commands = session.commands.filter(
      (c) => input.name === undefined || c.name === input.name,
    );
    if (input.name !== undefined && commands.length === 0) {
      throw new TorvelError(
        "unknown_command",
        `${unknownCommandMessage(
          input.name,
          session.commands.map((c) => c.name),
        )} catalog.list without name lists every command.`,
      );
    }
    if (input.op !== undefined) {
      const [command] = commands;
      if (input.name === undefined || command === undefined) {
        throw new TorvelError("invalid_input", "op needs name: the command whose op it is.");
      }
      const one = opSchema(command, input.op);
      if (one === null) {
        const ops = opSummaries(command).map((o) => o.op);
        throw new TorvelError(
          "invalid_input",
          ops.length === 0
            ? `${command.name} takes no list of edits, so it has no ops.`
            : `${command.name} has no op "${input.op}"; its ops: ${ops.join(", ")}.`,
        );
      }
      if (input.kind === undefined) return { command: command.name, op: input.op, ...one };
      if (one.kinds === undefined) {
        throw new TorvelError(
          "invalid_input",
          `${command.name} op "${input.op}" takes no model object, so it has no kinds.`,
        );
      }
      const kind = kindSchema(input.kind);
      if (kind === null) throw new TorvelError("invalid_input", unknownKindMessage(input.kind));
      return { command: command.name, op: input.op, ...kind };
    }
    // One command's entry writes shared schemas once and names its ops; the whole catalog,
    // which MCP builds its tool definitions from, keeps them inline.
    const reuse = input.name === undefined ? "inline" : "ref";
    const entries = commands.map((c) => catalogEntry(c, session, reuse));
    if (input.name === undefined && input.responseFormat === "concise") {
      return { commands: entries.map(catalogSummary) };
    }
    return { commands: entries };
  },
});

export const auditList = defineCommand({
  name: "audit.list",
  title: "Audit log",
  use: "Use to review who changed what, for example after an agent made edits.",
  description:
    "Recent commands with who issued them (gui, cli, mcp:<client>), input, outcome, revisions and diff, newest first, `limit` per page. Pass nextCursor as cursor for older entries.",
  scope: "read",
  ui: { label: "Agent Activity", icon: "report" },
  input: {
    limit: z.number().int().min(1).max(1000).default(100),
    cursor: AuditCursor.optional().describe("nextCursor from the previous page."),
  },
  agentDefaults: { limit: 20 },
  output: AuditPage,
  examples: [
    { title: "Latest 20", input: { limit: 20 } },
    { title: "Next page", input: { limit: 20, cursor: "81" } },
  ],
  handler: (input, { session }) => session.audit.page(input.limit, input.cursor),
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

export const approvalWithdraw = defineCommand({
  name: "approval.withdraw",
  title: "Withdraw my pending calls",
  use: "Use when a call of yours is waiting for the user's approval and you no longer want it to run.",
  description:
    "Withdraws calls this agent has waiting for approval: the one given as `call` (same command and input), or every one without it. Each fails with code cancelled and never runs, even if the user would have approved it. Touches no other caller's requests and nothing in the model. MCP calls it for you when you cancel a call that is waiting.",
  scope: "read",
  actors: ["mcp", "cli"],
  ui: { label: "Withdraw Pending Calls", icon: "undo" },
  input: {
    call: z
      .object({ command: z.string().min(1), input: z.unknown() })
      .strict()
      .optional()
      .describe("Only the waiting call to this command with this input; omit for all of them."),
  },
  output: z.object({ withdrawn: z.array(PendingApproval) }).strict(),
  examples: [
    { title: "Withdraw all", input: {} },
    {
      title: "Withdraw one call",
      input: { call: { command: "model.apply", input: { expectedRevision: 3, ops: [] } } },
    },
  ],
  handler: (input, { session, actor }) => ({
    withdrawn: session.approvals.withdraw(
      actorLabel(actor),
      input.call === undefined
        ? undefined
        : { command: input.call.command, input: summarizeInput(input.call.input) },
    ),
  }),
});

export const approvalAccept = defineCommand({
  name: "approval.accept",
  title: "Accept agent change",
  use: "Use from the GUI to let a pending agent command run.",
  description: "Lets a pending agent command run. GUI only.",
  scope: "write",
  effects: { destructive: false, idempotent: false, openWorld: false },
  actors: ["gui"],
  ui: { label: "Accept", icon: "check" },
  presence: { target: (input) => input.id },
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
  effects: { destructive: false, idempotent: false, openWorld: false },
  actors: ["gui"],
  ui: { label: "Reject", icon: "close" },
  presence: { target: (input) => input.id },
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
  effects: { destructive: true, idempotent: true, openWorld: false },
  actors: ["gui"],
  ui: { label: "Set Agent Permissions", icon: "shield" },
  presence: {
    required: (input, session) =>
      widens(session.agentPolicy, policy(input.granted, input.requireApproval)),
  },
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
  effects: { openWorld: true },
  ui: { label: "Import CSV", icon: "table" },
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
      throw new TorvelError("not_found", `Cannot read ${path}`);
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
