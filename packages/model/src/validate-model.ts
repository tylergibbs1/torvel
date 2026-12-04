import {
  type AttributeValue,
  type Layout,
  type Model,
  type ModelObject,
  type Placement,
  polylineLength,
  unreachable,
  type ValidationIssue,
} from "@torvel/contracts";
import type { TickDistribution } from "@torvel/engine";
import { cycles, type FlowGraph, flowGraph, reachableFrom } from "./graph.ts";
import { error, warning } from "./issues.ts";
import { type PathLengths, pathLengths, resolveTravel } from "./paths.ts";
import { distributionTicks, durationTicks, maxTicks, travelTicks } from "./ticks.ts";
import { movementIssues } from "./validate-movement.ts";

/**
 * Semantic checks on a schema-valid model. Errors make the model unrunnable;
 * warnings point at likely mistakes that still allow a run.
 */
export function validateModel(model: Model, layout?: Layout): ValidationIssue[] {
  const graph = flowGraph(model);
  const lengths = pathLengths(layout);
  return [
    ...duplicateIds(model),
    ...connectionIssues(model),
    ...topologyIssues(graph),
    ...referenceIssues(model),
    ...routerIssues(model, graph),
    ...timeoutIssues(model, graph),
    ...attributeIssues(model),
    ...entityTypeFlowIssues(model, graph),
    ...pathIssues(model, layout),
    ...movementIssues(model, layout),
    ...durationIssues(model, lengths),
    ...zeroDurationCycles(graph, lengths),
    ...scheduleIssues(model),
    ...(layout ? layoutIssues(model, layout) : []),
    ...(layout ? overlapIssues(model, layout) : []),
  ];
}

function duplicateIds(model: Model): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const check = (what: string, ids: readonly string[]) => {
    const seen = new Set<string>();
    for (const id of ids) {
      if (seen.has(id)) {
        issues.push(error("duplicate_id", `Duplicate ${what} id "${id}"`, { objectId: id }));
      }
      seen.add(id);
    }
  };
  check(
    "object",
    model.objects.map((o) => o.id),
  );
  check(
    "entity type",
    model.entityTypes.map((t) => t.id),
  );
  check(
    "schedule",
    model.schedules.map((s) => s.id),
  );
  check(
    "connection",
    model.connections.map((c) => c.id),
  );
  check(
    "assumption",
    model.assumptions.map((a) => a.id),
  );
  return issues;
}

function connectionIssues(model: Model): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const byId = new Map(model.objects.map((o) => [o.id as string, o]));
  const pairs = new Set<string>();
  model.connections.forEach((c, i) => {
    const path = ["model", "connections", i];
    const from = byId.get(c.from);
    const to = byId.get(c.to);
    if (!from)
      issues.push(
        error("unknown_reference", `Connection "${c.id}" starts at unknown object "${c.from}"`, {
          path,
        }),
      );
    if (!to)
      issues.push(
        error("unknown_reference", `Connection "${c.id}" ends at unknown object "${c.to}"`, {
          path,
        }),
      );
    if (!from || !to) return;
    const bad = (msg: string) =>
      issues.push(error("invalid_connection", msg, { objectId: c.from, path }));
    if (from.kind === "resourcePool" || to.kind === "resourcePool") {
      bad(`Connection "${c.id}" links resource pool; pools are used by processors, not connected`);
    } else if (from.kind === "sink")
      bad(`Connection "${c.id}" leaves sink "${from.id}"; sinks have no outputs`);
    else if (to.kind === "source")
      bad(`Connection "${c.id}" enters source "${to.id}"; sources have no inputs`);
    else if (c.from === c.to) bad(`Connection "${c.id}" connects "${c.from}" to itself`);
    const key = `${c.from}->${c.to}`;
    if (pairs.has(key)) bad(`"${c.from}" is connected to "${c.to}" more than once`);
    pairs.add(key);
  });
  return issues;
}

function topologyIssues(graph: FlowGraph): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const sources: string[] = [];
  for (const [id, o] of graph.nodes) {
    if (o.kind === "source") sources.push(id);
    const outs = graph.outputs.get(id)?.length ?? 0;
    if (o.kind === "sink") continue;
    if (outs === 0) {
      issues.push(
        error(
          "unconnected_output",
          `${label(o)} has no outgoing connection; entities would have nowhere to go`,
          { objectId: id },
        ),
      );
    } else if (outs > 1 + extraOutputs(o) && o.kind !== "router") {
      issues.push(
        error(
          "multiple_outputs",
          `${label(o)} has ${outs} outgoing connections; use a router to split flow`,
          { objectId: id },
        ),
      );
    }
  }
  if (sources.length === 0 && graph.nodes.size > 0) {
    issues.push(warning("no_source", "The model has no source, so no entities will be created"));
  }
  const reached = reachableFrom(graph, sources);
  for (const [id, o] of graph.nodes) {
    if (!reached.has(id)) {
      issues.push(
        warning("unreachable", `${label(o)} cannot be reached from any source`, { objectId: id }),
      );
    }
  }
  return issues;
}

function referenceIssues(model: Model): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const types = new Set<string>(model.entityTypes.map((t) => t.id));
  const schedules = new Set<string>(model.schedules.map((s) => s.id));
  const pools = new Map(
    model.objects.filter((o) => o.kind === "resourcePool").map((p) => [p.id as string, p]),
  );
  const usedPools = new Set<string>();
  const usedSchedules = new Set<string>();
  const missingType = (o: ModelObject, t: string, field: string) => {
    if (!types.has(t)) {
      issues.push(
        error(
          "missing_entity_type",
          `${label(o)} refers to unknown entity type "${t}" in ${field}`,
          { objectId: o.id },
        ),
      );
    }
  };
  for (const o of model.objects) {
    if (o.kind === "source") missingType(o, o.entityType, "entityType");
    if (o.kind === "batch" || o.kind === "split" || o.kind === "assemble")
      missingType(o, o.outputEntityType, "outputEntityType");
    if (o.kind === "match") for (const t of o.entityTypes) missingType(o, t, "entityTypes");
    if (o.kind === "assemble") for (const p of o.parts) missingType(o, p.entityType, "parts");
    if (o.kind === "measureEnd")
      for (const s of o.starts) {
        if (model.objects.some((x) => x.id === s && x.kind === "measureStart")) continue;
        issues.push(
          error(
            "unknown_reference",
            `${label(o)} lists "${s}" as a start, which is not a Measure start`,
            {
              objectId: o.id,
            },
          ),
        );
      }
    if (o.kind === "gate" && o.control.kind === "schedule") {
      usedSchedules.add(o.control.schedule);
      if (!schedules.has(o.control.schedule))
        issues.push(
          error(
            "unknown_reference",
            `${label(o)} follows unknown schedule "${o.control.schedule}"`,
            {
              objectId: o.id,
            },
          ),
        );
    }
    if (o.kind === "processor")
      for (const c of o.setup?.changeovers ?? []) {
        missingType(o, c.from, "setup");
        missingType(o, c.to, "setup");
      }
    if ((o.kind === "processor" || o.kind === "resourcePool") && o.schedule !== undefined) {
      usedSchedules.add(o.schedule);
      if (!schedules.has(o.schedule)) {
        issues.push(
          error("unknown_reference", `${label(o)} uses unknown schedule "${o.schedule}"`, {
            objectId: o.id,
          }),
        );
      }
    }
    const needs = (set: readonly { pool: string; quantity: number }[], what: string) => {
      const seen = new Set<string>();
      for (const r of set) {
        usedPools.add(r.pool);
        const pool = pools.get(r.pool);
        if (seen.has(r.pool))
          issues.push(
            error("unknown_reference", `${label(o)} lists pool "${r.pool}" twice${what}`, {
              objectId: o.id,
            }),
          );
        seen.add(r.pool);
        if (pool === undefined) {
          issues.push(
            error(
              "unknown_reference",
              `${label(o)} requires unknown resource pool "${r.pool}"${what}`,
              { objectId: o.id },
            ),
          );
        } else if (pool.kind === "resourcePool" && r.quantity > pool.capacity) {
          issues.push(
            error(
              "unsatisfiable_resource",
              `${label(o)} needs ${r.quantity} of "${r.pool}"${what} but the pool has only ${pool.capacity}`,
              { objectId: o.id },
            ),
          );
        }
      }
    };
    if (o.kind === "processor") needs(o.resources, "");
    if (o.kind === "seize") {
      if (o.resourceSets.length === 0)
        issues.push(
          error(
            "unsatisfiable_resource",
            `${label(o)} takes no resources; give it a set of pools to seize`,
            { objectId: o.id },
          ),
        );
      const many = o.resourceSets.length > 1;
      for (const [i, set] of o.resourceSets.entries()) needs(set, many ? ` in set ${i + 1}` : "");
    }
    if (o.kind === "release" && o.release.kind === "pools") {
      for (const p of o.release.pools) {
        if (!pools.has(p))
          issues.push(
            error("unknown_reference", `${label(o)} releases unknown resource pool "${p}"`, {
              objectId: o.id,
            }),
          );
      }
    }
  }
  for (const id of pools.keys()) {
    if (!usedPools.has(id))
      issues.push(
        warning("unused", `Resource pool "${id}" is not used by any Service or Seize`, {
          objectId: id,
        }),
      );
  }
  for (const s of model.schedules) {
    if (!usedSchedules.has(s.id))
      issues.push(warning("unused", `Schedule "${s.id}" is not used`, { objectId: s.id }));
  }
  return issues;
}

/** Outputs an object has besides its main one: a queue's divert target. */
function extraOutputs(o: ModelObject): number {
  return o.kind === "queue" && o.timeout?.kind === "divert" ? 1 : 0;
}

/** A diverting queue's target must be one of its outputs, and not its only one. */
function timeoutIssues(model: Model, graph: FlowGraph): ValidationIssue[] {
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

function routerIssues(model: Model, graph: FlowGraph): ValidationIssue[] {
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

function attributeIssues(model: Model): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const types = new Map(model.entityTypes.map((t) => [t.id as string, t]));
  const typeOf = (v: AttributeValue) => (typeof v === "number" ? "number" : "string");
  for (const o of model.objects) {
    if (o.kind === "source") {
      const attrs = types.get(o.entityType)?.attributes ?? {};
      for (const a of o.assign) {
        const def = attrs[a.attribute];
        if (def === undefined) {
          issues.push(
            error(
              "attribute_mismatch",
              `${label(o)} assigns "${a.attribute}", which entity type "${o.entityType}" does not define`,
              { objectId: o.id },
            ),
          );
          continue;
        }
        const values =
          a.value.kind === "fixed" ? [a.value.value] : a.value.options.map((x) => x.value);
        if (values.some((v) => typeOf(v) !== def.type)) {
          issues.push(
            error(
              "attribute_mismatch",
              `${label(o)} assigns a non-${def.type} value to "${a.attribute}"`,
              { objectId: o.id },
            ),
          );
        }
      }
    }
    const rule =
      o.kind === "queue" && typeof o.discipline === "object"
        ? o.discipline
        : o.kind === "processor"
          ? o.resourcePriority
          : o.kind === "seize"
            ? o.priority
            : undefined;
    if (rule !== undefined) {
      const lacking = model.entityTypes.filter(
        (t) => t.attributes[rule.attribute]?.type !== "number",
      );
      if (lacking.length > 0) {
        issues.push(
          error(
            "attribute_mismatch",
            `${label(o)} ranks by "${rule.attribute}", which must be a number attribute of every entity type; ${lacking
              .map((t) => `"${t.name}"`)
              .join(", ")} ${lacking.length === 1 ? "has" : "have"} no number "${rule.attribute}"`,
            { objectId: o.id },
          ),
        );
      }
    }
    if (o.kind === "match" && o.key !== undefined) {
      const key = o.key;
      const defs = o.entityTypes.map((t) => types.get(t)?.attributes[key]);
      const lacking = o.entityTypes.filter((_, i) => defs[i] === undefined);
      if (lacking.length > 0)
        issues.push(
          error(
            "attribute_mismatch",
            `${label(o)} matches on "${key}", which ${lacking.map((t) => `"${t}"`).join(" and ")} ${lacking.length === 1 ? "does" : "do"} not define`,
            { objectId: o.id },
          ),
        );
      else if (defs[0]?.type !== defs[1]?.type)
        issues.push(
          error(
            "attribute_mismatch",
            `${label(o)} matches on "${key}", which is a number in one type and text in the other`,
            { objectId: o.id },
          ),
        );
    }
    const assigned =
      o.kind === "assign"
        ? o.assign
        : o.kind === "router" && o.rule.kind === "condition"
          ? o.rule.cases.map((c) => ({
              attribute: c.when.attribute,
              value: { kind: "fixed" as const, value: c.when.value },
            }))
          : [];
    for (const a of assigned) {
      const defs = model.entityTypes
        .map((t) => t.attributes[a.attribute])
        .filter((d) => d !== undefined);
      const values =
        a.value.kind === "fixed" ? [a.value.value] : a.value.options.map((x) => x.value);
      const verb = o.kind === "assign" ? "assigns" : "compares";
      if (defs.length === 0) {
        issues.push(
          error(
            "attribute_mismatch",
            `${label(o)} ${verb} "${a.attribute}", which no entity type defines`,
            { objectId: o.id },
          ),
        );
      } else if (values.some((v) => !defs.some((d) => d.type === typeOf(v)))) {
        issues.push(
          error(
            "attribute_mismatch",
            `${label(o)} ${verb} "${a.attribute}" with a value of the wrong type`,
            { objectId: o.id },
          ),
        );
      }
    }
    if (o.kind === "router" && o.rule.kind === "condition") {
      for (const { when } of o.rule.cases) {
        const ordered = when.op !== "=" && when.op !== "!=";
        if (ordered && typeof when.value !== "number") {
          issues.push(
            error(
              "attribute_mismatch",
              `${label(o)} compares "${when.attribute}" with ${when.op}, which needs a number`,
              { objectId: o.id },
            ),
          );
        }
      }
    }
    if (o.kind === "router" && o.rule.kind === "byAttribute") {
      const { attribute, cases } = o.rule;
      const defs = model.entityTypes
        .map((t) => t.attributes[attribute])
        .filter((d) => d !== undefined);
      if (defs.length === 0) {
        issues.push(
          error(
            "attribute_mismatch",
            `${label(o)} routes by "${attribute}", which no entity type defines`,
            { objectId: o.id },
          ),
        );
      } else if (cases.some((c) => !defs.some((d) => d.type === typeOf(c.equals)))) {
        issues.push(
          error(
            "attribute_mismatch",
            `${label(o)} compares "${attribute}" with a value of the wrong type`,
            { objectId: o.id },
          ),
        );
      }
    }
  }
  return issues;
}

/**
 * The entity types that can reach each object: what sources make, changed by
 * the objects that make new entities. Null where the types cannot be known
 * statically (after an Unbatch or a router choosing by attribute), which
 * silences the check below.
 */
function typesReaching(graph: FlowGraph): Map<string, Set<string> | null> {
  const into = new Map<string, Set<string> | null>();
  const out = (o: ModelObject, types: Set<string> | null): Set<string> | null => {
    if (o.kind === "source") return new Set([o.entityType]);
    if (o.kind === "batch" || o.kind === "split" || o.kind === "assemble")
      return new Set([o.outputEntityType]);
    const byAttribute =
      o.kind === "router" && (o.rule.kind === "byAttribute" || o.rule.kind === "condition");
    if (o.kind === "unbatch" || byAttribute) return null;
    return types;
  };
  for (let changed = true; changed; ) {
    changed = false;
    for (const [id, o] of graph.nodes) {
      const sent = out(o, into.get(id) ?? new Set());
      for (const to of graph.outputs.get(id) ?? []) {
        const have = into.get(to);
        if (have === null) continue;
        if (sent === null) {
          into.set(to, null);
          changed = true;
          continue;
        }
        const set = have ?? new Set<string>();
        const size = set.size;
        for (const t of sent) set.add(t);
        if (have === undefined || set.size !== size) changed = true;
        into.set(to, set);
      }
    }
  }
  return into;
}

/** A Match or Assemble refuses entities of other types for good, which then wait forever. */
function entityTypeFlowIssues(model: Model, graph: FlowGraph): ValidationIssue[] {
  const reaching = typesReaching(graph);
  const issues: ValidationIssue[] = [];
  for (const o of model.objects) {
    const takes =
      o.kind === "match"
        ? new Set<string>(o.entityTypes)
        : o.kind === "assemble"
          ? new Set<string>(o.parts.map((p) => p.entityType))
          : null;
    const arriving = reaching.get(o.id);
    if (takes === null || !arriving) continue;
    const stray = [...arriving].filter((t) => !takes.has(t)).sort();
    if (stray.length > 0)
      issues.push(
        warning(
          "unaccepted_entity_type",
          `${label(o)} can receive entity type ${stray.map((t) => `"${t}"`).join(", ")}, which it does not take; such entities would wait in front of it forever`,
          { objectId: o.id },
        ),
      );
  }
  return issues;
}

/** Converted duration of every timed parameter, for the checks below. */
export function nodeDurations(
  o: ModelObject,
  lengths: PathLengths,
): { field: string; ticks: TickDistribution | null }[] {
  switch (o.kind) {
    case "source":
      return [{ field: "interarrival", ticks: distributionTicks(o.interarrival) }];
    case "processor":
      return [
        { field: "processTime", ticks: distributionTicks(o.processTime) },
        ...(o.downtime
          ? [
              {
                field: "downtime.timeBetweenFailures",
                ticks: distributionTicks(o.downtime.timeBetweenFailures),
              },
              { field: "downtime.timeToRepair", ticks: distributionTicks(o.downtime.timeToRepair) },
            ]
          : []),
      ];
    case "delay":
      return [{ field: "duration", ticks: distributionTicks(o.duration) }];
    case "transportLink": {
      // A missing path is reported by pathIssues.
      const travel = resolveTravel(o.travel, lengths);
      return travel ? [{ field: "travel", ticks: travelTicks(travel) }] : [];
    }
    case "storage":
      return o.dwell ? [{ field: "dwell", ticks: distributionTicks(o.dwell) }] : [];
    case "queue":
      return o.timeout
        ? [{ field: "timeout.after", ticks: distributionTicks(o.timeout.after) }]
        : [];
    case "gate": {
      if (o.control.kind === "schedule") return [];
      const ticks = durationTicks(o.control.interval);
      return [
        {
          field: "control.interval",
          ticks: ticks === null ? null : { kind: "constant", ticks },
        },
      ];
    }
    case "sink":
    case "resourcePool":
    case "router":
    case "batch":
    case "split":
    case "seize":
    case "release":
    case "match":
    case "assemble":
    case "unbatch":
    case "assign":
    case "measureStart":
    case "measureEnd":
      return [];
    default:
      return unreachable(o);
  }
}

function durationIssues(model: Model, lengths: PathLengths): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  for (const o of model.objects) {
    if (o.kind === "source" && durationTicks(o.startAt) === null) {
      issues.push(
        error(
          "unrepresentable_duration",
          `${label(o)} startAt is too large to represent in ms ticks`,
          { objectId: o.id },
        ),
      );
    }
    for (const { field, ticks } of nodeDurations(o, lengths)) {
      if (ticks === null) {
        issues.push(
          error(
            "unrepresentable_duration",
            `${label(o)} ${field} is too large to represent in ms ticks`,
            { objectId: o.id },
          ),
        );
      } else if (maxTicks(ticks) === 0) {
        const fatal =
          o.kind === "source" ||
          field === "downtime.timeBetweenFailures" ||
          field === "control.interval";
        const msg = `${label(o)} ${field} is always 0 ms after rounding to whole ticks`;
        issues.push(
          fatal
            ? error("zero_duration", `${msg}; this would create unlimited events at one instant`, {
                objectId: o.id,
              })
            : warning("zero_duration", msg, { objectId: o.id }),
        );
      }
    }
  }
  return issues;
}

/** A cycle in which every object always takes zero time would loop forever at one instant. */
function zeroDurationCycles(graph: FlowGraph, lengths: PathLengths): ValidationIssue[] {
  const alwaysZero = (o: ModelObject) =>
    nodeDurations(o, lengths)
      // Failures and timeouts do not hold up the entities that pass through.
      .filter((d) => !d.field.startsWith("downtime") && d.field !== "timeout.after")
      .every((d) => d.ticks !== null && maxTicks(d.ticks) === 0);
  return cycles(graph)
    .filter((comp) =>
      comp.every((id) => {
        const o = graph.nodes.get(id);
        return o !== undefined && alwaysZero(o);
      }),
    )
    .map((comp) =>
      error(
        "zero_duration_cycle",
        `Objects ${comp.map((c) => `"${c}"`).join(" -> ")} form a loop that takes no time; entities could circulate forever`,
        { objectId: comp[0] ?? "" },
      ),
    );
}

function scheduleIssues(model: Model): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  for (const s of model.schedules) {
    const cycle = durationTicks(s.cycle);
    const shifts = s.shifts.map((sh) => ({
      start: durationTicks(sh.start),
      end: durationTicks(sh.end),
    }));
    const bad = (msg: string) =>
      issues.push(error("invalid_schedule", `Schedule "${s.id}": ${msg}`, { objectId: s.id }));
    if (cycle === null || shifts.some((x) => x.start === null || x.end === null)) {
      bad("a time is too large to represent in ms ticks");
      continue;
    }
    const sorted = (shifts as { start: number; end: number }[])
      .slice()
      .sort((a, b) => a.start - b.start);
    sorted.forEach((x, i) => {
      if (x.start >= x.end) bad(`shift ${i + 1} must end after it starts`);
      if (x.end > cycle) bad(`shift ${i + 1} ends after the ${cycle} ms cycle`);
      const prev = sorted[i - 1];
      if (prev && x.start < prev.end) bad("shifts overlap");
    });
    for (const [what, list] of [
      ["break", s.breaks],
      ["exception", s.exceptions],
    ] as const) {
      list.forEach((x, i) => {
        const start = durationTicks(x.start);
        const end = durationTicks(x.end);
        if (start === null || end === null) bad(`${what} ${i + 1} is too large for ms ticks`);
        else if (start >= end) bad(`${what} ${i + 1} must end after it starts`);
        else if (what === "break" && end > cycle)
          bad(`break ${i + 1} ends after the ${cycle} ms cycle`);
      });
    }
    const most = Math.max(0, ...s.shifts.map((sh) => sh.capacity ?? 0));
    for (const o of model.objects) {
      if (o.kind === "resourcePool" && o.schedule === s.id && most > o.capacity) {
        issues.push(
          error(
            "invalid_schedule",
            `Schedule "${s.id}" puts ${most} units of ${label(o)} on duty, more than its capacity of ${o.capacity}`,
            { objectId: o.id },
          ),
        );
      }
    }
  }
  return issues;
}

/** Every path a Move To follows exists in the layout and is drawn for that link. */
function pathIssues(model: Model, layout: Layout | undefined): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  for (const o of model.objects) {
    if (o.kind !== "transportLink" || o.travel.kind !== "path") continue;
    const id = o.travel.path;
    const path = layout?.paths.find((p) => p.id === id);
    if (!path) {
      issues.push(
        error(
          "missing_path",
          layout
            ? `${label(o)} follows path "${id}", which is not in the layout`
            : `${label(o)} follows path "${id}" but no layout was given`,
          { objectId: o.id },
        ),
      );
    } else if (path.transportLink !== o.id) {
      issues.push(
        error(
          "missing_path",
          `${label(o)} follows path "${id}", which is drawn for "${path.transportLink}"`,
          { objectId: o.id },
        ),
      );
    }
  }
  return issues;
}

function layoutIssues(model: Model, layout: Layout): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const byId = new Map(model.objects.map((o) => [o.id as string, o]));
  for (const id of Object.keys(layout.objects)) {
    if (!byId.has(id))
      issues.push(
        warning("layout_mismatch", `Layout places unknown object "${id}"`, { objectId: id }),
      );
  }
  for (const p of layout.paths) {
    const link = byId.get(p.transportLink);
    if (link?.kind !== "transportLink") {
      issues.push(
        error(
          "unknown_reference",
          `Layout path "${p.id}" is bound to "${p.transportLink}", which is not a transport link`,
          { objectId: p.transportLink },
        ),
      );
      continue;
    }
    if (link.travel.kind !== "distance") continue;
    const modelMetres =
      link.travel.distance.value * (link.travel.distance.unit === "mm" ? 0.001 : 1);
    const drawn = polylineLength(p.points);
    if (Math.abs(drawn - modelMetres) > 0.01 * modelMetres) {
      issues.push(
        warning(
          "layout_mismatch",
          `Path "${p.id}" is ${drawn.toFixed(2)} m long but ${label(link)} uses ${modelMetres.toFixed(2)} m; travel time follows the model value`,
          { objectId: link.id },
        ),
      );
    }
  }
  return issues;
}

/** Overlaps thinner than this (1 mm) are contact, not a clash. */
const CONTACT_M = 0.001;

/** A placement's floor box; quarter turns swap width and depth, as the editor draws them. */
function floorBox(p: Placement) {
  const turned = Math.abs(Math.round(p.rotation / 90)) % 2 === 1;
  const hw = (turned ? p.size.depth : p.size.width) / 2;
  const hd = (turned ? p.size.width : p.size.depth) / 2;
  return { minX: p.x - hw, maxX: p.x + hw, minY: p.y - hd, maxY: p.y + hd };
}

/**
 * Pairs of placed objects whose floor boxes overlap: two machines on one spot. A transport link
 * runs into what it connects, so a link and its own ends never count.
 */
function overlapIssues(model: Model, layout: Layout): ValidationIssue[] {
  const joined = new Set(
    model.connections.flatMap((c) => [`${c.from} ${c.to}`, `${c.to} ${c.from}`]),
  );
  const feeds = (a: ModelObject, b: ModelObject) =>
    (a.kind === "transportLink" || b.kind === "transportLink") && joined.has(`${a.id} ${b.id}`);
  const placed = model.objects.flatMap((o) => {
    const p = layout.objects[o.id];
    return p ? [{ o, box: floorBox(p) }] : [];
  });
  const issues: ValidationIssue[] = [];
  placed.forEach((a, i) => {
    for (const b of placed.slice(i + 1)) {
      const w = Math.min(a.box.maxX, b.box.maxX) - Math.max(a.box.minX, b.box.minX);
      const d = Math.min(a.box.maxY, b.box.maxY) - Math.max(a.box.minY, b.box.minY);
      if (w > CONTACT_M && d > CONTACT_M && !feeds(a.o, b.o))
        issues.push(
          warning(
            "layout_overlap",
            `${label(a.o)} and ${label(b.o)} overlap on the floor by ${w.toFixed(2)} × ${d.toFixed(2)} m`,
            { objectId: a.o.id },
          ),
        );
    }
  });
  return issues;
}

function label(o: ModelObject): string {
  return `${o.kind} "${o.id}"`;
}
