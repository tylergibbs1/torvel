import type { Model, ValidationIssue } from "@torvel/contracts";
import type { FlowGraph } from "../graph.ts";
import { error, warning } from "../issues.ts";
import { distributionTicks, durationTicks, timingTicks } from "../ticks.ts";
import { type FamilyDurations, label } from "./shared.ts";

// Checks of the process family (packages/contracts/src/objects/process.ts).

const none = () => [];

export const PROCESS_DURATIONS: FamilyDurations<"process"> = {
  source: (o) => [{ field: "interarrival", ticks: distributionTicks(o.interarrival) }],
  sink: none,
  queue: (o) =>
    o.timeout ? [{ field: "timeout.after", ticks: distributionTicks(o.timeout.after) }] : [],
  delay: (o) => [{ field: "duration", ticks: timingTicks(o.duration) }],
  processor: (o) => [
    { field: "processTime", ticks: timingTicks(o.processTime) },
    ...(o.downtime
      ? [
          {
            field: "downtime.timeBetweenFailures",
            ticks: distributionTicks(o.downtime.timeBetweenFailures),
          },
          { field: "downtime.timeToRepair", ticks: distributionTicks(o.downtime.timeToRepair) },
        ]
      : []),
  ],
  router: none,
  gate: (o) => {
    if (o.control.kind === "schedule") return [];
    const ticks = durationTicks(o.control.interval);
    return [
      {
        field: "control.interval",
        ticks: ticks === null ? null : { kind: "constant", ticks },
      },
    ];
  },
  batch: none,
  split: none,
  match: none,
  assemble: none,
  unbatch: none,
  assign: none,
  measureStart: none,
  measureEnd: none,
};

/** A diverting queue's target must be one of its outputs, and not its only one. */
export function timeoutIssues(model: Model, graph: FlowGraph): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  for (const o of model.objects) {
    if (o.kind !== "queue" || o.timeout?.kind !== "divert") continue;
    const to = o.timeout.to;
    const outs = graph.outputs.get(o.id) ?? [];
    const problem = !outs.includes(to)
      ? `${label(o)} diverts timed-out entities to "${to}", which is not one of its connected outputs`
      : outs.length < 2
        ? `${label(o)} diverts timed-out entities to "${to}", its only output; connect a main output too`
        : null;
    if (problem !== null) issues.push(error("invalid_timeout", problem, { objectId: o.id }));
  }
  return issues;
}

export function routerIssues(model: Model, graph: FlowGraph): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  for (const o of model.objects) {
    if (o.kind !== "router") continue;
    const outs = new Set(graph.outputs.get(o.id) ?? []);
    const r = o.rule;
    const targets: string[] =
      r.kind === "probability"
        ? r.branches.map((b) => b.to)
        : r.kind === "byAttribute" || r.kind === "condition"
          ? [...r.cases.map((c) => c.to), r.default]
          : r.to;
    const many = r.kind === "byAttribute" || r.kind === "condition";
    const unique = many ? [...new Set(targets)] : targets;
    if (new Set(unique).size !== unique.length) {
      issues.push(
        error("invalid_router", `${label(o)} lists the same target more than once`, {
          objectId: o.id,
        }),
      );
    }
    for (const t of new Set(targets)) {
      if (!outs.has(t)) {
        issues.push(
          error(
            "invalid_router",
            `${label(o)} routes to "${t}", which is not one of its connected outputs`,
            { objectId: o.id },
          ),
        );
      }
    }
    for (const out of outs) {
      if (!targets.includes(out)) {
        issues.push(
          warning(
            "invalid_router",
            `${label(o)} is connected to "${out}" but its rule never chooses it`,
            { objectId: o.id },
          ),
        );
      }
    }
  }
  return issues;
}
