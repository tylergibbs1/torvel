import {
  canonicalJson,
  type Duration,
  type Layout,
  type Model,
  type Project,
  type ScenarioRef,
  type Speed,
  type TimeUnit,
  TorvelError,
  type ValidationIssue,
} from "@torvel/contracts";
import type { EngineEntityType, EngineModel, EngineMovement, FieldExpr } from "@torvel/engine";
import { type CompileContext, must } from "./compile/context.ts";
import { resolveBeltLengths } from "./compile/conveyor.ts";
import { compileNode } from "./compile/index.ts";
import { checkExpression, modelScope } from "./expr/check.ts";
import { type Lowering, lowerExpression, lowerTiming } from "./expr/lower.ts";
import { type FleetRoutes, resolveFleetRoutes } from "./fleet/routes.ts";
import { flowGraph } from "./graph.ts";
import { hashModel } from "./hash.ts";
import { compileObservers } from "./observers.ts";
import { applyScenario } from "./scenario.ts";
import { sha256Hex } from "./sha256.ts";
import {
  resolvePaths,
  resolveTravels,
  type Travels,
  type WalkDistances,
  walkDistances,
} from "./space/index.ts";
import { resolveStoragePlaces, type StoragePlaces } from "./storage/geometry.ts";
import { distributionTicks, durationTicks, travelTicks } from "./ticks.ts";
import { validateModel } from "./validate-model.ts";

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
  // Drawn belt lengths become metres here, so the engine and the hash see the resolved value.
  const belted = resolveBeltLengths(applied.model, options.layout);
  const graph = flowGraph(belted);
  const travels = resolveTravels(belted, options.layout, graph);
  const walks = walkDistances(belted, options.layout).byPool;
  const fleets = resolveFleetRoutes(belted, options.layout, graph);
  const storage = resolveStoragePlaces(belted, options.layout, graph);
  const resolved = resolvePaths(belted, travels);
  // Walking distances and fleet routes come from the layout, so moving the floor plan changes
  // the hash; a model with neither keeps the hash of the model alone.
  const fromLayout = {
    ...(walks.size === 0 ? {} : { walks: Object.fromEntries(walks) }),
    ...(fleets.size === 0 ? {} : { fleets: Object.fromEntries(fleets) }),
    ...(storage.size === 0 ? {} : { storage: Object.fromEntries(storage) }),
  };
  return {
    ok: true,
    engineModel: toEngineModel(belted, travels, walks, fleets, storage),
    model: applied.model,
    modelHash:
      Object.keys(fromLayout).length === 0
        ? hashModel(resolved)
        : sha256Hex(canonicalJson({ model: resolved, ...fromLayout })),
    warnings: issues,
  };
}

function toEngineModel(
  model: Model,
  travels: Travels,
  walks: ReadonlyMap<string, WalkDistances>,
  fleets: FleetRoutes,
  storage: StoragePlaces,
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
  const schedule = (id: string | undefined) =>
    id === undefined ? null : must(scheduleIndex.get(id), `unknown schedule ${id}`);
  const interval = (i: { start: Duration; end: Duration }, what: string) => ({
    start: must(durationTicks(i.start), `${what} start`),
    end: must(durationTicks(i.end), `${what} end`),
  });

  const lowering: Lowering = {
    scope: modelScope(model),
    attrIndexByType: (name) => entityTypes.map((_, t) => attrIndex(t, name)),
  };
  /** Validation has typed every field, so a parse or type issue here is a compiler bug. */
  const lowerField = (text: string, where: string, unit?: TimeUnit): FieldExpr => {
    const checked = checkExpression(text, lowering.scope, ["number", "duration", "string", "bool"]);
    if (!checked.ok) throw new TorvelError("internal", `compile: ${where}: ${checked.message}`);
    const { expr, type } = checked;
    return {
      where,
      expr:
        unit !== undefined && (type === "number" || type === "duration")
          ? lowerTiming(expr, type, unit, lowering)
          : lowerExpression(expr, lowering),
    };
  };

  const cx: CompileContext = {
    model,
    graph,
    travels,
    fleets,
    storage,
    entityTypes,
    attrIndex,
    node,
    next: (o) => node(must(graph.outputs.get(o.id)?.[0], `${o.id} has no output`)),
    dist: (d, what) => must(distributionTicks(d), what),
    timing: (t, what) =>
      t.kind === "expression"
        ? { kind: "expression", field: lowerField(t.expr, what, t.unit) }
        : must(distributionTicks(t), what),
    expr: (text, where) => lowerField(text, where),
    cap: (c) => (c.kind === "finite" ? c.value : Number.POSITIVE_INFINITY),
    type: (id) => must(typeIndex.get(id), `unknown entity type ${id}`),
    pool: (id) => must(poolIndex.get(id), `unknown pool ${id}`),
    schedule,
    priority: (rule) => ({
      attributeIndexByType: entityTypes.map((_, t) =>
        must(attrIndex(t, rule.attribute), `priority attribute ${rule.attribute}`),
      ),
      highestFirst: rule.order === "highestFirst",
    }),
  };
  const nodes = flow.map((o) => compileNode(o, cx));
  const observers = compileObservers(model, lowering, node, (id) => poolIndex.get(id));

  return {
    ...(observers === undefined ? {} : { observers }),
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
    ticks: w.metres.map((row, i) =>
      row.map((metres, j) => {
        const seconds = w.seconds?.[i]?.[j];
        if (seconds !== undefined)
          return must(durationTicks({ value: seconds, unit: "s" }), `${pool} walk`);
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
