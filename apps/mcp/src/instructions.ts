/**
 * The server instructions an MCP client puts in front of the agent. They name
 * only tools the agent can call (skills.test.ts checks), say which tools are
 * listed, how long a waited call may take, and whether a person is watching.
 */

/** Tools listed by default; every other command still answers when called by name. */
export const CORE_TOOLS = [
  "find_commands",
  "call_command",
  "skill_reference",
  "model_inspect",
  "model_apply",
  "simulation_start",
  "results_get",
  "job_status",
] as const;

export type Toolset = "core" | "all";

export function instructions(options: {
  readonly toolset: Toolset;
  readonly backend: string;
  readonly waitLimitMs: number;
}): string {
  const tools =
    options.toolset === "core"
      ? "Listed tools: model_inspect (objects, connections, revision), model_apply (edits as one undoable step, with expectedRevision), simulation_start, results_get, job_status. Everything else is a command: find_commands {query} returns matching commands with their parameters, and call_command {command, params} runs one, checked against its schema first."
      : "Typical flow: model_inspect, model_get_object, model_apply with expectedRevision, scenario_create for what-ifs, simulation_start, results_get, experiment_run, history_undo. find_commands {query} searches every command.";
  return [
    "Torvel is a discrete-event simulation workbench for factories and warehouses. Every action is a typed command shared with the app and the CLI.",
    'Start: for anything beyond one edit, call skill_reference {"skill":"torvel-modeling"} first (workflow, worked examples, known traps); "torvel-experiments" for comparisons, "torvel-movement" for pedestrians or road traffic, "torvel-dynamics" for system dynamics, agent-based or hybrid models, "torvel-reporting" for a bug report.',
    tools,
    "Verify, do not assume: model_diff is the dry run of model_apply. model_apply reports newIssues; when an edit introduces validation issues the call is an error with applied: true, so the edit is kept: fix forward, do not resend. simulation_start and experiment_run take expect: [{metric, min?, max?, ciExcludes?}]; a miss is an error that keeps the run.",
    `A wait: true call answers still_running after ${Math.round(options.waitLimitMs / 1000)} s; the job carries on. Do not start it again; call job_status {jobId}.`,
    'Results are concise by default (rounded means with 95% CI half-widths, names next to ids); responseFormat "detailed" gives everything. Every error has code, message, retry and next: the step to take.',
    'Object kinds accept display labels and aliases (Service, Select Output, Move To); catalog_list {"name":"model_apply","op":"add_object"} gives that edit op\'s fields and every object kind in one line; add "kind":"Tank" for one kind\'s fields. Durations are {value, unit} with unit ms|s|min|h.',
    "The user's current selection in the app comes with every reply; when they say 'this', 'these' or 'the selected', use it. To see what they see, view_capture returns a picture of the open tab with a caption (in the core listing: call_command {\"command\":\"view.capture\"}).",
    options.backend,
  ].join("\n");
}

const MAX_SELECTED = 32;

/** The reply's selection line, or null when nothing is selected. */
export function selectionLine(
  selected: readonly { readonly id: string; readonly name: string | null }[],
): string | null {
  if (selected.length === 0) return null;
  const shown = selected
    .slice(0, MAX_SELECTED)
    .map((s) => (s.name === null ? s.id : `${s.name} (${s.id})`));
  const more = selected.length > MAX_SELECTED ? `, and ${selected.length - MAX_SELECTED} more` : "";
  return `[Selected in Torvel right now: ${shown.join(", ")}${more}]`;
}
