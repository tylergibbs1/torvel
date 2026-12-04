import type { Movement, ObjectId } from "@torvel/contracts";
import { type PedResult, PedScenario, PedSimulation } from "@torvel/pedestrian";
import type { ContinuousComponent } from "@torvel/stepper";
import { type TrafficResult, TrafficScenario, TrafficSimulation } from "@torvel/traffic";
import type { z } from "zod";
import type { Coupling, HybridIssue } from "./schema.ts";

/**
 * Walkers and vehicles joined to the process model (docs/hybrid-time.md, movement
 * couplings). Each drawn part is a fixed-step part of the hybrid clock; what crosses
 * between it and the process happens at the instant it is seen: a walker reaching a
 * server or an exit, or a vehicle leaving the network, at the step boundary where the
 * step that saw it ends; an entity leaving through a sink at its own instant, landing on
 * the held movement state (it moves from the next step).
 */

/** The drawn parts the couplings use, checked and ready to step, and who links to what. */
export interface MovementParts {
  readonly pedestrians: PedScenario | null;
  readonly traffic: TrafficScenario | null;
  /** Service area → the source its walkers enter the process at. */
  readonly service: ReadonlyMap<string, ObjectId>;
  /** Walker source → the pool its walkers staff (prepareHybrid starts the pool with none). */
  readonly staff: ReadonlyMap<string, ObjectId>;
  /** Road → the source its leaving vehicles enter the process at. */
  readonly arrivals: ReadonlyMap<string, ObjectId>;
  /** Sink → the vehicle source each entity leaving it sends a vehicle from. */
  readonly departures: ReadonlyMap<ObjectId, string>;
}

type Issue = (code: HybridIssue["code"], path: string, message: string) => void;

/** Checks the movement couplings against what the project draws; `horizon` in ticks (ms). */
export function prepareMovement(
  couplings: readonly Coupling[],
  movement: Movement,
  horizon: number,
  issue: Issue,
): MovementParts {
  const service = new Map<string, ObjectId>();
  const staff = new Map<string, ObjectId>();
  const arrivals = new Map<string, ObjectId>();
  const departures = new Map<ObjectId, string>();
  const walkers = couplings.some((c) => c.kind === "walkerService" || c.kind === "walkerStaff");
  const vehicles = couplings.some(
    (c) => c.kind === "vehicleArrivals" || c.kind === "vehicleDepartures",
  );
  const pedestrians = walkers
    ? scenario(PedScenario, movement.pedestrians, "pedestrians", horizon, issue)
    : null;
  const traffic = vehicles
    ? scenario(TrafficScenario, movement.traffic, "traffic", horizon, issue)
    : null;
  const roadEnds = new Set(
    traffic?.sources.flatMap((s) => s.routes.map((r) => r.roads[r.roads.length - 1])) ?? [],
  );
  const once = <K, V>(map: Map<K, V>, key: K, value: V, path: string, what: string) => {
    if (map.has(key)) issue("coupling", path, `${String(key)} is already ${what}`);
    else map.set(key, value);
  };
  couplings.forEach((c, i) => {
    const path = `couplings.${i}`;
    switch (c.kind) {
      case "walkerService":
        if (pedestrians === null) return;
        if (!pedestrians.areas.some((a) => a.kind === "service" && a.id === c.area))
          issue("movement", `${path}.area`, `${c.area} is not a drawn service area`);
        else once(service, c.area, c.source, `${path}.area`, "served by the process");
        return;
      case "walkerStaff":
        if (pedestrians === null) return;
        if (!pedestrians.sources.some((s) => s.id === c.walkers))
          issue("movement", `${path}.walkers`, `${c.walkers} is not a drawn walker source`);
        else once(staff, c.walkers, c.pool, `${path}.walkers`, "staffing a pool");
        return;
      case "vehicleArrivals":
        if (traffic === null) return;
        if (!roadEnds.has(c.road))
          issue("movement", `${path}.road`, `no vehicle route ends on the road ${c.road}`);
        else once(arrivals, c.road, c.source, `${path}.road`, "delivering to the process");
        return;
      case "vehicleDepartures":
        if (traffic === null) return;
        if (!traffic.sources.some((s) => s.id === c.vehicles))
          issue("movement", `${path}.vehicles`, `${c.vehicles} is not a drawn vehicle source`);
        else once(departures, c.sink, c.vehicles, `${path}.sink`, "sending vehicles");
        return;
      default:
        return;
    }
  });
  return { pedestrians, traffic, service, staff, arrivals, departures };
}

/** Parses a drawn part for a run of `horizon` ms; its step must divide the run. */
function scenario<T extends { readonly stepMs: number }>(
  schema: z.ZodType<T>,
  drawn: object | undefined,
  what: "pedestrians" | "traffic",
  horizon: number,
  issue: Issue,
): T | null {
  if (drawn === undefined) {
    issue("movement", what, `the project draws no ${what === "traffic" ? "roads" : what}`);
    return null;
  }
  const parsed = schema.safeParse({ ...drawn, duration: { value: horizon, unit: "ms" } });
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    issue("movement", [what, ...(first?.path ?? [])].join("."), first?.message ?? "invalid");
    return null;
  }
  if (horizon % parsed.data.stepMs !== 0)
    issue("time", what, `the run is not a whole number of ${parsed.data.stepMs} ms steps`);
  return parsed.data;
}

/** What the hybrid run does for the movement parts. */
export interface MovementHost {
  /** An entity arrives at a driven source at tick `at`; `owned` hears its id. */
  arrive(source: ObjectId, at: number, owned?: (entity: number) => void): void;
  /** `pool` has `units` units from tick `at`. */
  staff(pool: ObjectId, units: number, at: number): void;
}

export interface MovementResult {
  readonly pedestrians: PedResult | null;
  readonly traffic: TrafficResult | null;
  /** Walkers each linked service area handed to the process. */
  readonly served: Record<string, number>;
  /** Units each staffed pool had at the end. */
  readonly staff: Record<string, number>;
  /** Vehicles each linked road delivered to the process. */
  readonly delivered: Record<string, number>;
  /** Vehicles each linked vehicle source sent when entities left. */
  readonly sent: Record<string, number>;
}

export interface MovementRuntime {
  readonly components: readonly ContinuousComponent[];
  /** An entity (and the ones batched into it) left the process through `sink`. */
  left(sink: ObjectId, entities: readonly number[]): void;
  result(): MovementResult;
}

const count = (keys: Iterable<string>) =>
  Object.fromEntries([...keys].map((k) => [k, 0])) as Record<string, number>;

/** Starts the linked movement parts of a prepared hybrid model for one replication. */
export function startMovement(
  parts: MovementParts,
  seed: number,
  host: MovementHost,
): MovementRuntime {
  const served = count(parts.service.keys());
  const staffed = count(parts.staff.values());
  const delivered = count(parts.arrivals.keys());
  const sent = count(parts.departures.values());
  /** Process entity → the walker standing at a server for it. */
  const waiting = new Map<number, number>();
  const components: ContinuousComponent[] = [];
  // Hooks fire inside a step; what they cause happens at the boundary that step ends on.
  let pending: (() => void)[] = [];
  let boundary = 0;

  const ped =
    parts.pedestrians === null
      ? null
      : new PedSimulation(
          { ...parts.pedestrians, seed },
          {
            links: {
              heldAreas: [...parts.service.keys()],
              onServe(area, walker) {
                const source = parts.service.get(area) as ObjectId;
                const at = boundary;
                pending.push(() =>
                  host.arrive(source, at, (entity) => waiting.set(entity, walker)),
                );
                served[area] = (served[area] ?? 0) + 1;
              },
              onExit(source) {
                const pool = parts.staff.get(source);
                if (pool === undefined) return;
                const units = (staffed[pool] ?? 0) + 1;
                staffed[pool] = units;
                const at = boundary;
                pending.push(() => host.staff(pool, units, at));
              },
            },
          },
        );
  const traffic =
    parts.traffic === null
      ? null
      : new TrafficSimulation(
          { ...parts.traffic, seed },
          {
            links: {
              drivenSources: [...new Set(parts.departures.values())],
              onExit(road) {
                const source = parts.arrivals.get(road);
                if (source === undefined) return;
                delivered[road] = (delivered[road] ?? 0) + 1;
                const at = boundary;
                pending.push(() => host.arrive(source, at));
              },
            },
          },
        );

  for (const [id, sim] of [
    ["pedestrians", ped],
    ["traffic", traffic],
  ] as const) {
    if (sim === null) continue;
    components.push({
      id,
      stepTicks: sim.stepMs,
      prepare(to) {
        boundary = to;
        sim.step();
      },
      commit() {
        const due = pending;
        pending = [];
        for (const f of due) f();
      },
    });
  }

  return {
    components,
    left(sink, entities) {
      for (const entity of entities) {
        const walker = waiting.get(entity);
        if (walker === undefined) continue;
        waiting.delete(entity);
        ped?.finishService(walker);
      }
      const vehicles = parts.departures.get(sink);
      if (vehicles !== undefined && traffic !== null) {
        traffic.release(vehicles);
        sent[vehicles] = (sent[vehicles] ?? 0) + 1;
      }
    },
    result: () => ({
      pedestrians: ped?.result() ?? null,
      traffic: traffic?.result() ?? null,
      served,
      staff: staffed,
      delivered,
      sent,
    }),
  };
}
