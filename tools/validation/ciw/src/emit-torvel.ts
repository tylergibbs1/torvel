import type { Distribution, Project, ProjectInput } from "@torvel/contracts";
import { parseProject } from "@torvel/model";
import { type Branch, type Dist, EXIT, type StationSpec, type ValidModel } from "./spec.ts";

/** Entity attribute holding the class id; byAttribute routers read it. */
export const CLASS_ATTRIBUTE = "cls";
/** Number attribute holding a class's Ciw priority; priority queues rank it lowest first. */
export const PRIORITY_ATTRIBUTE = "priority";
/** Torvel seeds replication i with BASE_SEED + i. */
export const TORVEL_BASE_SEED = 1;

type ObjectInput = ProjectInput["model"]["objects"] extends (infer O)[] | undefined ? O : never;
type ConnectionInput = { id: string; from: string; to: string };

export const torvelIds = {
  source: (cls: string) => `src_${cls}`,
  queue: (station: string) => `q_${station}`,
  processor: (station: string) => `p_${station}`,
  router: (station: string) => `r_${station}`,
  classRouter: (station: string, cls: string) => `r_${station}_${cls}`,
  schedule: (station: string) => `shift_${station}`,
  sink: EXIT,
} as const;

export function torvelDistribution(d: Dist): Distribution {
  const unit = "min" as const;
  switch (d.kind) {
    case "exponential":
      return { kind: "exponential", mean: d.mean, unit };
    case "constant":
      return { kind: "constant", value: d.value, unit };
    case "uniform":
      return { kind: "uniform", min: d.min, max: d.max, unit };
    case "triangular":
      return { kind: "triangular", min: d.min, mode: d.mode, max: d.max, unit };
    case "lognormal":
      return { kind: "lognormal", mean: d.mean, sd: d.sd, unit };
    case "erlang":
      return { kind: "erlang", k: d.k, mean: d.mean, unit };
    case "empirical":
      return { kind: "empirical", values: [...d.values], weights: [...d.probs], unit };
  }
}

const sameBranches = (a: readonly Branch[], b: readonly Branch[]) =>
  a.length === b.length && a.every((x, i) => x.to === b[i]?.to && x.p === b[i]?.p);

/**
 * Builds the Torvel project for a model and parses it with the contracts schema.
 * Mapping: each station is a Queue (omitted when its capacity is 0) feeding a
 * Processor; routing after service is a probability Router, split first by a
 * byAttribute Router on the class when classes route differently.
 */
export function emitTorvel(model: ValidModel): Project {
  const objects: ObjectInput[] = [];
  const connections: ConnectionInput[] = [];
  const connect = (from: string, to: string) => {
    if (!connections.some((c) => c.from === from && c.to === to))
      connections.push({ id: `c${connections.length + 1}`, from, to });
  };
  const stationById = new Map(model.stations.map((s) => [s.id, s]));
  const entries = new Set(model.classes.map((c) => c.entry));
  /** A zero-place station has no Queue unless arrivals enter it (then a dropping gate). */
  const hasQueue = (s: StationSpec) => s.queueCapacity !== 0 || entries.has(s.id);
  const inputOf = (target: string): string => {
    if (target === EXIT) return torvelIds.sink;
    const s = stationById.get(target) as StationSpec;
    return hasQueue(s) ? torvelIds.queue(s.id) : torvelIds.processor(s.id);
  };

  for (const c of model.classes) {
    const id = torvelIds.source(c.id);
    objects.push({
      kind: "source",
      id,
      name: `${c.name} arrivals`,
      entityType: c.id,
      interarrival: torvelDistribution(c.interarrival),
      // Never triggers: an entry queue is unbounded or drops (see defineModel).
      whenBlocked: "queueAtSource",
    });
    connect(id, inputOf(c.entry));
  }

  /** Emits the routing decision `branches` starting at `from`. */
  const route = (from: string, routerId: string, name: string, branches: readonly Branch[]) => {
    const [only] = branches;
    if (branches.length === 1 && only !== undefined) {
      connect(from, inputOf(only.to));
      return;
    }
    objects.push({
      kind: "router",
      id: routerId,
      name,
      rule: {
        kind: "probability",
        branches: branches.map((b) => ({ to: inputOf(b.to), weight: b.p })),
      },
    });
    connect(from, routerId);
    for (const b of branches) connect(routerId, inputOf(b.to));
  };

  const ranked = model.classes.some((c) => c.priority !== undefined);
  const schedules: NonNullable<ProjectInput["model"]["schedules"]> = [];
  for (const s of model.stations) {
    const processor = torvelIds.processor(s.id);
    if (hasQueue(s)) {
      const queue = torvelIds.queue(s.id);
      objects.push({
        kind: "queue",
        id: queue,
        name: `${s.name} queue`,
        capacity:
          s.queueCapacity === "unbounded"
            ? { kind: "unbounded" }
            : { kind: "finite", value: s.queueCapacity },
        // A finite entry queue takes arrivals only (defineModel): Ciw rejects them when full.
        ...(s.queueCapacity !== "unbounded" && entries.has(s.id) ? { whenFull: "drop" } : {}),
        ...(ranked
          ? {
              discipline: {
                kind: "priority",
                attribute: PRIORITY_ATTRIBUTE,
                order: "lowestFirst",
              },
            }
          : {}),
      });
      connect(queue, processor);
    }
    if (s.shift !== undefined) {
      schedules.push({
        id: torvelIds.schedule(s.id),
        name: `${s.name} shift`,
        cycle: { value: s.shift.cycle, unit: "min" },
        shifts: [
          { start: { value: 0, unit: "min" }, end: { value: s.shift.onUntil, unit: "min" } },
        ],
      });
    }
    objects.push({
      kind: "processor",
      id: processor,
      name: s.name,
      capacity: s.servers,
      processTime: torvelDistribution(s.service),
      ...(s.shift === undefined ? {} : { schedule: torvelIds.schedule(s.id) }),
    });

    const visiting = model.classes.filter((c) => c.routes[s.id] !== undefined);
    const first = visiting[0]?.routes[s.id];
    if (first === undefined) continue;
    if (visiting.every((c) => sameBranches(c.routes[s.id] as readonly Branch[], first))) {
      route(processor, torvelIds.router(s.id), `After ${s.name}`, first);
      continue;
    }
    const byClass = torvelIds.router(s.id);
    const targetOf = (cls: string, branches: readonly Branch[]) => {
      const [only] = branches;
      if (branches.length === 1 && only !== undefined) return inputOf(only.to);
      const id = torvelIds.classRouter(s.id, cls);
      route(byClass, id, `After ${s.name} (${cls})`, branches);
      return id;
    };
    const targets = visiting.map((c) => ({
      cls: c.id,
      to: targetOf(c.id, c.routes[s.id] as readonly Branch[]),
    }));
    const fallback = targets[targets.length - 1] as { cls: string; to: string };
    objects.push({
      kind: "router",
      id: byClass,
      name: `After ${s.name}, by class`,
      rule: {
        kind: "byAttribute",
        attribute: CLASS_ATTRIBUTE,
        cases: targets.slice(0, -1).map((t) => ({ equals: t.cls, to: t.to })),
        default: fallback.to,
      },
    });
    connect(processor, byClass);
    for (const t of targets) connect(byClass, t.to);
  }
  objects.push({ kind: "sink", id: torvelIds.sink, name: "Exit" });

  const input: ProjectInput = {
    schemaVersion: 1,
    name: model.title,
    description: model.purpose,
    model: {
      entityTypes: model.classes.map((c) => ({
        id: c.id,
        name: c.name,
        attributes: {
          [CLASS_ATTRIBUTE]: { type: "string", default: c.id },
          ...(c.priority === undefined
            ? {}
            : { [PRIORITY_ATTRIBUTE]: { type: "number", default: c.priority } }),
        },
      })),
      objects,
      connections,
      schedules,
    },
    runSettings: {
      horizon: { value: model.horizon, unit: "min" },
      warmup: { value: model.warmup, unit: "min" },
      replications: model.replications,
      seedPolicy: { kind: "sequential", baseSeed: TORVEL_BASE_SEED },
    },
  };
  const parsed = parseProject(input);
  if (!parsed.ok)
    throw new Error(
      `Torvel rejected model "${model.id}":\n  ${parsed.issues.map((i) => i.message).join("\n  ")}`,
    );
  return parsed.value;
}
