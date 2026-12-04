import { TICKS_PER_UNIT } from "@torvel/stepper";
import type { AbmIssue, AbmModel, Action, Quantity, Trigger } from "./schema.ts";

/**
 * Checks the references between parts of a parsed model; empty when it can run.
 * `sources` lists the driven sources of the process model in a hybrid run; without
 * one, a `release` action is an issue.
 */
export function validateAbm(model: AbmModel, sources?: readonly string[]): AbmIssue[] {
  const issues: AbmIssue[] = [];
  const issue = (code: AbmIssue["code"], path: string, message: string) =>
    issues.push({ code, path, message });
  const env = model.environment.kind;
  const types = new Map(model.agentTypes.map((t) => [t.name, t]));
  const allStates = new Set(model.agentTypes.flatMap((t) => t.states));

  const seenTypes = new Set<string>();
  for (const t of model.agentTypes) {
    const at = `agentTypes.${t.name}`;
    if (seenTypes.has(t.name)) issue("duplicate_name", at, `two agent types are named ${t.name}`);
    seenTypes.add(t.name);
    const states = new Set<string>();
    for (const s of t.states) {
      if (states.has(s)) issue("duplicate_name", `${at}.states`, `the state ${s} is listed twice`);
      states.add(s);
    }
    const state = (name: string, path: string) => {
      if (!states.has(name)) issue("unknown_state", path, `${name} is not a state of ${t.name}`);
    };
    const variable = (name: string, path: string) => {
      if (!(name in t.variables)) {
        issue("unknown_variable", path, `${name} is not a variable of ${t.name}`);
      }
    };
    const needsNeighbors = (path: string) => {
      if (env === "none") {
        issue("environment", path, "neighbours need a grid, continuous or network environment");
      }
    };
    const quantity = (q: Quantity, path: string) => {
      if (q.kind === "variable") variable(q.name, path);
      else needsNeighbors(path);
      if (q.kind === "similarNeighbors") variable(q.variable, path);
      if (q.kind === "neighbors" && q.state !== undefined && !allStates.has(q.state)) {
        issue("unknown_state", path, `no agent type has a state ${q.state}`);
      }
    };
    const trigger = (tr: Trigger, path: string) => {
      const conditions = tr.kind === "condition" ? tr.when : (tr.guard ?? []);
      conditions.forEach((c, i) => {
        quantity(c.quantity, `${path}.${tr.kind === "condition" ? "when" : "guard"}.${i}`);
      });
    };
    const action = (a: Action, path: string) => {
      if (a.kind === "set" || a.kind === "add") variable(a.variable, path);
      if (a.kind === "send" && (a.to === "neighbors" || a.to === "randomNeighbor")) {
        needsNeighbors(path);
      }
      if (a.kind === "move" && env !== "grid" && env !== "continuous") {
        issue("environment", path, "move needs a grid or continuous environment");
      }
      if (a.kind === "release" && sources === undefined) {
        issue("process", path, "release needs a process model: run the model with hybrid.run");
      } else if (a.kind === "release" && !sources?.includes(a.source)) {
        issue("process", path, `${a.source} is not a driven source of the process model`);
      }
    };
    state(t.initial, `${at}.initial`);
    t.transitions.forEach((tr, i) => {
      const path = `${at}.transitions.${i}`;
      state(tr.from, `${path}.from`);
      if (tr.to !== undefined) state(tr.to, `${path}.to`);
      else if (tr.trigger.kind === "condition") {
        issue(
          "condition_internal",
          path,
          "a condition transition must change state, or it would fire again at once",
        );
      }
      trigger(tr.trigger, `${path}.trigger`);
      tr.actions.forEach((a, j) => {
        action(a, `${path}.actions.${j}`);
      });
    });
  }

  let agents = 0;
  model.populations.forEach((p, i) => {
    const path = `populations.${i}`;
    agents += p.count;
    const t = types.get(p.type);
    if (t === undefined) {
      issue("unknown_type", `${path}.type`, `${p.type} is not an agent type`);
      return;
    }
    if (p.state !== undefined && !t.states.includes(p.state)) {
      issue("unknown_state", `${path}.state`, `${p.state} is not a state of ${t.name}`);
    }
    for (const v of Object.keys(p.variables)) {
      if (!(v in t.variables)) {
        issue("unknown_variable", `${path}.variables`, `${v} is not a variable of ${t.name}`);
      }
    }
  });
  const e = model.environment;
  if (e.kind === "grid" && agents > e.columns * e.rows) {
    issue(
      "too_many_agents",
      "populations",
      `${agents} agents do not fit ${e.columns}×${e.rows} cells`,
    );
  }
  if (e.kind === "network" && e.graph.kind === "ring" && e.graph.degree % 2 !== 0) {
    issue("environment", "environment.graph.degree", "a ring's degree must be even");
  }

  const tpu = TICKS_PER_UNIT[model.time.units];
  const { stop, sampleEvery } = model.time;
  if (!Number.isInteger(stop * tpu) || !Number.isInteger(sampleEvery * tpu)) {
    issue("time", "time", "stop and sampleEvery must be whole milliseconds");
  } else if ((stop * tpu) % (sampleEvery * tpu) !== 0) {
    issue("time", "time.sampleEvery", "sampleEvery must divide stop");
  }
  return issues;
}
