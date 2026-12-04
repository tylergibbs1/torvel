import { ErrorCode, type GetPromptResult, McpError } from "@modelcontextprotocol/sdk/types.js";

/**
 * Workflows a user can pick in their MCP client (prompts are user-controlled).
 * Each is a brief for the agent: which tools, in which order, and what makes
 * an answer trustworthy in a simulation (replications, intervals, no claims of
 * optimality).
 */

interface Argument {
  readonly name: string;
  readonly description: string;
  readonly required: boolean;
}

interface PromptSpec {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly arguments: readonly Argument[];
  readonly text: (args: Readonly<Record<string, string>>) => string;
}

const EVIDENCE =
  "Report means with their 95% confidence intervals, name the scenario and replication count, and never call a result optimal: say what was compared.";

export const PROMPTS: readonly PromptSpec[] = [
  {
    name: "find_bottleneck",
    title: "Find the bottleneck",
    description: "Find which station or resource limits the open model, with evidence.",
    arguments: [
      {
        name: "scenario",
        description: 'Scenario to analyse (default "baseline").',
        required: false,
      },
    ],
    text: ({ scenario = "baseline" }) =>
      `Find the bottleneck of the open model (scenario "${scenario}").
1. model_inspect to see the stations, queues and resource pools.
2. simulation_start with wait: true and at least 10 replications, then results_get.
3. Compare utilization (utilizationCalendar counts off-shift time as idle) with the queue in front of each station (occupancyMean of the upstream queue). A long queue in front of a busy station is the usual sign; check whether throughput is already set by arrivals.
4. Confirm with experiment_run: one candidate per suspect with its capacity raised by one, throughput as the objective. Only a candidate whose verdict is "best" is evidence of a bottleneck.
${EVIDENCE}`,
  },
  {
    name: "diagnose_object",
    title: "Why is this object starved, blocked or idle?",
    description: "Explain the behaviour of one station or queue from simulation results.",
    arguments: [
      {
        name: "object",
        description: "Object name or id, e.g. Inspection or proc_inspection.",
        required: true,
      },
    ],
    text: ({ object = "" }) =>
      `Explain why "${object}" behaves as it does in the open model.
1. model_inspect to find its id, then model_get_object for its parameters and incoming/outgoing connections.
2. Run the model (simulation_start, wait: true, 10 replications) and read results_get for it and its upstream and downstream neighbours.
3. Starved: look upstream (arrival rate, the stations and pools feeding it, shifts and downtime). Blocked: look downstream (full queues, slow stations). For a moment-by-moment view use simulation_start with mode "interactive", simulation_advance and simulation_history.
${EVIDENCE}`,
  },
  {
    name: "evaluate_change",
    title: "Evaluate a what-if change",
    description: "Test a proposed change as a scenario against the baseline, statistically.",
    arguments: [
      {
        name: "change",
        description: 'The change in words, e.g. "a third assembly operator".',
        required: true,
      },
    ],
    text: ({ change = "" }) =>
      `Evaluate this change without editing the baseline: ${change}.
1. model_inspect and model_get_object to find the objects and fields involved.
2. experiment_run with the change as a candidate (patches on the baseline), at least 10 replications and throughput (or the KPI the user cares about) as the objective; wait: true.
3. Read the verdict from results_get. If it is not "best", say the difference is not statistically significant at these settings.
If the user wants to keep the change as an alternative, scenario_create it; only model_apply when they ask to change the baseline.
${EVIDENCE}`,
  },
  {
    name: "fix_validation",
    title: "Fix validation errors",
    description: "Find why the open model does not validate and fix it with previewed edits.",
    arguments: [],
    text: () =>
      `Make the open model validate.
1. model_validate: each issue names an objectId and field path.
2. model_get_object for each object involved.
3. Preview the fix with model_diff, then apply it with model_apply (expectedRevision from project_info; on conflict re-read and retry).
4. model_validate again and report what was wrong and what you changed (history_list shows the step; history_undo reverts it).`,
  },
];

export function promptList() {
  return PROMPTS.map(({ name, title, description, arguments: args }) => ({
    name,
    title,
    description,
    arguments: args.map((a) => ({ ...a })),
  }));
}

export function getPrompt(name: string, args: Readonly<Record<string, string>>): GetPromptResult {
  const prompt = PROMPTS.find((p) => p.name === name);
  if (!prompt) throw new McpError(ErrorCode.InvalidParams, `Unknown prompt ${name}`);
  const missing = prompt.arguments.filter((a) => a.required && !args[a.name]);
  if (missing.length > 0) {
    throw new McpError(
      ErrorCode.InvalidParams,
      `Prompt ${name} needs ${missing.map((a) => a.name).join(", ")}`,
    );
  }
  return {
    description: prompt.description,
    messages: [{ role: "user", content: { type: "text", text: prompt.text(args) } }],
  };
}
