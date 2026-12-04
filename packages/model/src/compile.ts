import {
  type AttributeAssignment,
  canonicalJson,
  type Duration,
  type Layout,
  type Model,
  type ModelObject,
  type PriorityRule,
  type Project,
  type QueueDiscipline,
  type ScenarioRef,
  type Speed,
  TorvelError,
  unreachable,
  type ValidationIssue,
} from "@torvel/contracts";
import {
  cumulativeWeights,
  type EngineAssignment,
  type EngineEntityType,
  type EngineModel,
  type EngineMovement,
  type EngineNode,
  type EnginePriority,
  type EngineQueueDiscipline,
  type EngineRouterRule,
  type TickDistribution,
} from "@torvel/engine";
import { flowGraph } from "./graph.ts";
import { hashModel } from "./hash.ts";
import { type PathLengths, pathLengths, resolvePaths, resolveTravel } from "./paths.ts";
import { applyScenario } from "./scenario.ts";
import { sha256Hex } from "./sha256.ts";
import { distributionTicks, durationTicks, travelTicks } from "./ticks.ts";
import { validateModel } from "./validate-model.ts";
import { type WalkDistances, walkDistances } from "./walks.ts";

export type CompileResult =
  | {
      readonly ok: true;
      readonly engineModel: EngineModel;
      /** The scenario's effective semantic model (baseline + patches). */
      readonly model: Model;
      readonly modelHash: string;
      readonly warnings: readonly ValidationIssue[];
    }
  | { readonly ok: false; readonly issues: readonly ValidationIssue[] };

/**
 * Validates and compiles one scenario of a project into an engine model.
 * Fails with the validation issues if any error is found, so an engine model
 * only ever comes from a valid semantic model.
 */
/** `layout` supplies the paths that Move To objects follow; models without path travel need none. */
export function compile(
  project: Project,
  options: { scenario?: ScenarioRef; layout?: Layout } = {},
): CompileResult {
  const applied = applyScenario(project, options.scenario ?? "baseline");
  if (!applied.ok) return { ok: false, issues: applied.issues };
  const issues = validateModel(applied.model, options.layout);
  if (issues.some((i) => i.severity === "error")) return { ok: false, issues };
  const lengths = pathLengths(options.layout);
  const walks = walkDistances(applied.model, options.layout);
  const resolved = resolvePaths(applied.model, lengths);
  return {
    ok: true,
    engineModel: toEngineModel(applied.model, lengths, walks),
    model: applied.model,
    // Walking distances come from the layout, so moving the floor plan changes the hash.
    modelHash:
      walks.size === 0
        ? hashModel(resolved)
        : sha256Hex(canonicalJson({ model: resolved, walks: Object.fromEntries(walks) })),
    warnings: issues,
  };
}

/** Invariant guaranteed by validation; reaching the throw is a compiler bug. */
function must<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw new TorvelError("internal", `compile: ${what}`);
  return value;
}

function toEngineModel(
  model: Model,
  lengths: PathLengths,
  walks: ReadonlyMap<string, WalkDistances>,
): EngineModel {
  const graph = flowGraph(model);
  const flow = model.objects.filter((o) => o.kind !== "resourcePool");
  const pools = model.objects.filter((o) => o.kind === "resourcePool");
  const nodeIndex = new Map(flow.map((o, i) => [o.id as string, i]));
  const poolIndex = new Map(pools.map((p, i) => [p.id as string, i]));
  const scheduleIndex = new Map(model.schedules.map((s, i) => [s.id as string, i]));
  const typeIndex = new Map(model.entityTypes.map((t, i) => [t.id as string, i]));

  const entityTypes: EngineEntityType[] = model.entityTypes.map((t) => ({
    id: t.id,
    attributes: Object.keys(t.attributes)
      .sort()
      .map((name) => ({ name, default: must(t.attributes[name], name).default })),
  }));
  const attrIndex = (type: number, name: string): number | null => {
    const i = entityTypes[type]?.attributes.findIndex((a) => a.name === name) ?? -1;
    return i < 0 ? null : i;
  };

  const node = (id: string) => must(nodeIndex.get(id), `unknown node ${id}`);
  const next = (o: ModelObject) =>
    node(must(graph.outputs.get(o.id)?.[0], `${o.id} has no output`));
  const dist = (d: Parameters<typeof distributionTicks>[0], what: string): TickDistribution =>
    must(distributionTicks(d), what);
  const cap = (c: { kind: "finite"; value: number } | { kind: "unbounded" }) =>
    c.kind === "finite" ? c.value : Number.POSITIVE_INFINITY;
  const type = (id: string) => must(typeIndex.get(id), `unknown entity type ${id}`);
  const pool = (id: string) => must(poolIndex.get(id), `unknown pool ${id}`);
  const interval = (i: { start: Duration; end: Duration }, what: string) => ({
    start: must(durationTicks(i.start), `${what} start`),
    end: must(durationTicks(i.end), `${what} end`),
  });
  /** Listed pairs first; any other pair of different types takes `otherwise`. */
  const setupMatrix = (
    rule: NonNullable<Extract<ModelObject, { kind: "processor" }>["setup"]>,
    id: string,
  ) =>
    model.entityTypes.map((from, i) =>
      model.entityTypes.map((to, j) => {
        const listed = rule.changeovers.find((c) => c.from === from.id && c.to === to.id);
        if (listed) return dist(listed.time, `${id}.setup ${from.id}>${to.id}`);
        return i === j || rule.otherwise === undefined
          ? null
          : dist(rule.otherwise, `${id}.setup.otherwise`);
      }),
    );
  const schedule = (id: string | undefined) =>
    id === undefined ? null : must(scheduleIndex.get(id), `unknown schedule ${id}`);

  const priority = (rule: PriorityRule): EnginePriority => ({
    attributeIndexByType: entityTypes.map((_, t) =>
      must(attrIndex(t, rule.attribute), `priority attribute ${rule.attribute}`),
    ),
    highestFirst: rule.order === "highestFirst",
  });
  const discipline = (d: QueueDiscipline): EngineQueueDiscipline =>
    typeof d === "string" ? { kind: d } : { kind: "priority", ...priority(d) };

  const assignedValue = (v: AttributeAssignment["value"]): EngineAssignment["value"] =>
    v.kind === "fixed"
      ? v
      : {
          kind: "choice",
          values: v.options.map((x) => x.value),
          cumulative: cumulativeWeights(v.options.map((x) => x.weight)),
        };

  const routerRule = (o: Extract<ModelObject, { kind: "router" }>): EngineRouterRule => {
    const r = o.rule;
    switch (r.kind) {
      case "probability":
        return {
          kind: "probability",
          targets: r.branches.map((b) => node(b.to)),
          cumulative: cumulativeWeights(r.branches.map((b) => b.weight)),
        };
      case "roundRobin":
        return { kind: "roundRobin", targets: r.to.map(node) };
      case "shortestQueue":
        return { kind: "shortestQueue", targets: r.to.map(node) };
      case "external":
        return { kind: "external", targets: r.to.map(node) };
      case "condition":
        return {
          kind: "condition",
          cases: r.cases.map((c) => ({
            attributeIndexByType: entityTypes.map((_, t) => attrIndex(t, c.when.attribute)),
            op: c.when.op,
            value: c.when.value,
            target: node(c.to),
          })),
          defaultTarget: node(r.default),
        };
      case "byAttribute":
        return {
          kind: "byAttribute",
          attributeIndexByType: entityTypes.map((_, t) => attrIndex(t, r.attribute)),
          cases: r.cases.map((c) => ({ equals: c.equals, target: node(c.to) })),
          defaultTarget: node(r.default),
        };
    }
  };

  const toNode = (o: (typeof flow)[number]): EngineNode => {
    switch (o.kind) {
      case "source": {
        const t = type(o.entityType);
        return {
          kind: "source",
          id: o.id,
          next: next(o),
          entityType: t,
          interarrival: dist(o.interarrival, `${o.id}.interarrival`),
          startAt: must(durationTicks(o.startAt), `${o.id}.startAt`),
          maxArrivals: o.maxArrivals ?? null,
          whenBlocked: o.whenBlocked,
          assign: o.assign.map((a) => ({
            attribute: must(attrIndex(t, a.attribute), `${o.id} attribute ${a.attribute}`),
            value: assignedValue(a.value),
          })),
        };
      }
      case "sink":
        return { kind: "sink", id: o.id, disposition: o.disposition };
      case "queue": {
        const divert = o.timeout?.kind === "divert" ? o.timeout.to : null;
        const main = graph.outputs.get(o.id)?.find((to) => to !== divert);
        return {
          kind: "queue",
          id: o.id,
          next: node(must(main, `${o.id} has no output`)),
          capacity: cap(o.capacity),
          discipline: discipline(o.discipline),
          whenFull: o.whenFull,
          timeout:
            o.timeout === undefined
              ? null
              : {
                  after: dist(o.timeout.after, `${o.id}.timeout.after`),
                  divert: divert === null ? null : node(divert),
                },
        };
      }
      case "processor":
        return {
          kind: "processor",
          id: o.id,
          next: next(o),
          slots: o.capacity,
          processTime: dist(o.processTime, `${o.id}.processTime`),
          resources: o.resources.map((r) => ({ pool: pool(r.pool), quantity: r.quantity })),
          schedule: schedule(o.schedule),
          downtime: o.downtime
            ? {
                timeBetweenFailures: dist(o.downtime.timeBetweenFailures, `${o.id}.tbf`),
                timeToRepair: dist(o.downtime.timeToRepair, `${o.id}.ttr`),
                clock: o.downtime.clock,
                preemption: o.downtime.preemption,
              }
            : null,
          maintenance: o.maintenance
            ? {
                timeBetweenFailures: {
                  kind: "constant",
                  ticks: must(durationTicks(o.maintenance.every), `${o.id}.maintenance.every`),
                },
                timeToRepair: dist(o.maintenance.duration, `${o.id}.maintenance.duration`),
                clock: o.maintenance.clock,
                preemption: "none",
              }
            : null,
          setup: o.setup === undefined ? null : setupMatrix(o.setup, o.id),
          releaseOn: o.releaseOn,
          resourcePriority: o.resourcePriority === undefined ? null : priority(o.resourcePriority),
        };
      case "router":
        return { kind: "router", id: o.id, rule: routerRule(o) };
      case "batch":
        return {
          kind: "batch",
          id: o.id,
          next: next(o),
          size: o.size,
          outputType: type(o.outputEntityType),
        };
      case "split":
        return {
          kind: "split",
          id: o.id,
          next: next(o),
          count: o.count,
          outputType: type(o.outputEntityType),
        };
      case "delay":
        return {
          kind: "delay",
          id: o.id,
          next: next(o),
          duration: dist(o.duration, `${o.id}.duration`),
          capacity: cap(o.capacity),
        };
      case "transportLink":
        return {
          kind: "transportLink",
          id: o.id,
          next: next(o),
          travel: must(
            travelTicks(must(resolveTravel(o.travel, lengths), `${o.id}.travel.path`)),
            `${o.id}.travel`,
          ),
          capacity: cap(o.capacity),
        };
      case "storage":
        return {
          kind: "storage",
          id: o.id,
          next: next(o),
          dwell: o.dwell ? dist(o.dwell, `${o.id}.dwell`) : null,
          capacity: cap(o.capacity),
        };
      case "seize":
        return {
          kind: "seize",
          id: o.id,
          next: next(o),
          capacity: cap(o.capacity),
          sets: o.resourceSets.map((set) =>
            set.map((r) => ({ pool: pool(r.pool), quantity: r.quantity })),
          ),
          priority: o.priority === undefined ? null : priority(o.priority),
          preemption: o.preemption,
        };
      case "release":
        return {
          kind: "release",
          id: o.id,
          next: next(o),
          pools: o.release.kind === "all" ? null : o.release.pools.map(pool),
        };
      case "gate":
        return {
          kind: "gate",
          id: o.id,
          next: next(o),
          control:
            o.control.kind === "schedule"
              ? { kind: "schedule", schedule: must(schedule(o.control.schedule), o.id) }
              : {
                  kind: "takt",
                  interval: must(durationTicks(o.control.interval), `${o.id}.control.interval`),
                  count: o.control.count,
                },
        };
      case "match": {
        const [first, second] = o.entityTypes;
        const types = [
          type(must(first, `${o.id} first type`)),
          type(must(second, `${o.id} second type`)),
        ] as const;
        const key = o.key;
        return {
          kind: "match",
          id: o.id,
          next: next(o),
          types,
          keys:
            key === undefined
              ? null
              : [
                  must(attrIndex(types[0], key), `${o.id} key ${key}`),
                  must(attrIndex(types[1], key), `${o.id} key ${key}`),
                ],
          capacity: cap(o.capacity),
        };
      }
      case "assemble":
        return {
          kind: "assemble",
          id: o.id,
          next: next(o),
          parts: o.parts.map((p) => ({ type: type(p.entityType), quantity: p.quantity })),
          outputType: type(o.outputEntityType),
        };
      case "unbatch":
        return { kind: "unbatch", id: o.id, next: next(o) };
      case "assign":
        return {
          kind: "assign",
          id: o.id,
          next: next(o),
          assign: o.assign.map((a) => ({
            attributeIndexByType: entityTypes.map((_, t) => attrIndex(t, a.attribute)),
            value: assignedValue(a.value),
          })),
        };
      case "measureStart":
        return { kind: "measureStart", id: o.id, next: next(o) };
      case "measureEnd":
        return { kind: "measureEnd", id: o.id, next: next(o), starts: o.starts.map(node) };
      default:
        return unreachable(o);
    }
  };
  const nodes = flow.map(toNode);

  return {
    entityTypes,
    nodes,
    pools: pools.map((p) => ({
      id: p.id,
      capacity: p.capacity,
      schedule: schedule(p.schedule),
      movement: p.movement === undefined ? null : movement(p.id, p.movement, walks),
    })),
    schedules: model.schedules.map((s) => ({
      id: s.id,
      cycle: must(durationTicks(s.cycle), `${s.id}.cycle`),
      shifts: s.shifts
        .map((sh) => ({ ...interval(sh, `${s.id} shift`), capacity: sh.capacity ?? null }))
        .sort((a, b) => a.start - b.start),
      breaks: s.breaks.map((b) => interval(b, `${s.id} break`)),
      exceptions: s.exceptions.map((e) => interval(e, `${s.id} exception`)),
    })),
  };
}

function movement(
  pool: string,
  m: { readonly speed: Speed; readonly return: "home" | "stay" },
  walks: ReadonlyMap<string, WalkDistances>,
): EngineMovement {
  const w = must(walks.get(pool), `${pool} placements`);
  return {
    sites: w.sites,
    ticks: w.metres.map((row) =>
      row.map((metres) => {
        const t = travelTicks({
          kind: "distance",
          distance: { value: metres, unit: "m" },
          speed: m.speed,
        });
        return must(t?.kind === "constant" ? t.ticks : null, `${pool} walk`);
      }),
    ),
    returnHome: m.return === "home",
  };
}
