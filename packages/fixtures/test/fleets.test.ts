import { createHash } from "node:crypto";
import { Layout, type LayoutInput, Project, type ProjectInput } from "@torvel/contracts";
import { createSimulation, DEFAULT_HISTORY, DEFAULT_MOTION } from "@torvel/engine";
import { compile, executeRun, planRun } from "@torvel/model";
import { describe, expect, it } from "vitest";
import { exponential } from "../src/dsl.ts";
import {
  FLEET_DEADLOCK,
  fleetDispatchPriority,
  fleetTrapezoid,
  fleetZoneBlocking,
} from "../src/reference/fleets.ts";
import { completedReplications, expectDeterministic, run } from "./helpers.ts";

function outcomes(project: ProjectInput, layout: LayoutInput, replications = 1) {
  const parsed = Project.parse(project);
  const planned = planRun(parsed, {
    layout: Layout.parse(layout),
    settings: {
      ...parsed.runSettings,
      replications,
      seedPolicy: { kind: "sequential", baseSeed: 42 },
    },
  });
  if (!planned.ok) throw new Error(planned.issues.map((i) => i.message).join("\n"));
  return executeRun(planned.plan).outcomes;
}

const withModel = (
  p: ProjectInput,
  edit: (o: Record<string, unknown>) => object,
): ProjectInput => ({
  ...p,
  model: {
    ...p.model,
    objects: (p.model?.objects ?? []).map((o) => edit(o as Record<string, unknown>)),
  } as ProjectInput["model"],
});

describe("fleet deadlock", () => {
  it("stops the run with error deadlock and names the cycle instead of hanging", () => {
    const [outcome] = outcomes(FLEET_DEADLOCK.project, FLEET_DEADLOCK.layout);
    expect(outcome?.status).toBe("failed");
    if (outcome?.status !== "failed") return;
    expect(outcome.error.code).toBe("deadlock");
    // Vehicle 2 stopped at the edge of n3 first (holding n2); vehicle 1, holding n3, then stops
    // at the edge of n2, which closes the cycle at 50.1 s.
    expect(outcome.error.message).toBe(
      'Deadlock: vehicle 1 of "fleet" waits for zone n2, held by vehicle 2 of "fleet"; ' +
        'vehicle 2 of "fleet" waits for zone n3, held by vehicle 1 of "fleet". ' +
        "Each waits for the next round the loop, so none can move again. " +
        "Make a segment one-way, add a passing place, or turn off zoneControl.",
    );
  });

  it("runs the same head-on traffic to the end without zone control", () => {
    const free = withModel(FLEET_DEADLOCK.project, (o) =>
      o.kind === "fleet" ? { ...o, guidance: { kind: "network", zoneControl: false } } : o,
    );
    const [outcome] = outcomes(free, FLEET_DEADLOCK.layout);
    expect(outcome?.status).toBe("completed");
  });
});

describe("dispatch rules", () => {
  it("dispatches by an expression the same way as by the attribute it reads", () => {
    const byExpression = withModel(fleetDispatchPriority.project, (o) =>
      o.kind === "fleet" ? { ...o, dispatch: { kind: "expression", expr: "prio * 2" } } : o,
    );
    if (fleetDispatchPriority.kind !== "deterministic") throw new Error("deterministic expected");
    const [rep] = completedReplications(run(byExpression, fleetDispatchPriority.layout));
    if (!rep) throw new Error("no replication");
    expectDeterministic(rep.result, rep.trace, fleetDispatchPriority.expected);
  });

  it("serves the oldest request first under nearest idle (priority swapped back)", () => {
    const oldest = withModel(fleetDispatchPriority.project, (o) =>
      o.kind === "fleet" ? { ...o, dispatch: { kind: "nearestIdle" } } : o,
    );
    const [rep] = completedReplications(run(oldest, fleetDispatchPriority.layout));
    const loads = rep?.trace?.entries
      .filter((e) => e.kind === "load")
      .map((e) => [e.timeMs, e.entityId]);
    expect(loads).toEqual([
      [10_050, 0],
      [30_150, 1],
      [50_250, 2],
    ]);
  });
});

describe("zone control", () => {
  it("is what holds the second vehicle back: without it, it does not wait", () => {
    const open = withModel(fleetZoneBlocking.project, (o) =>
      o.kind === "fleet" ? { ...o, guidance: { kind: "network", zoneControl: false } } : o,
    );
    const [rep] = completedReplications(run(open, fleetZoneBlocking.layout));
    const rows = rep?.trace?.entries
      .filter((e) => e.kind === "load" || e.kind === "unload")
      .map((e) => [e.timeMs, e.kind, e.entityId]);
    expect(rows).toEqual([
      [50_050, "load", 0],
      [51_050, "load", 1],
      [70_100, "unload", 0],
      [71_100, "unload", 1],
    ]);
  });
});

describe("the motion log", () => {
  it("lists every drive of a fleet as a walk between its places", () => {
    if (fleetTrapezoid.kind !== "deterministic" || fleetTrapezoid.layout === undefined)
      throw new Error("layout expected");
    const compiled = compile(Project.parse(fleetTrapezoid.project), {
      layout: Layout.parse(fleetTrapezoid.layout),
    });
    if (!compiled.ok) throw new Error(JSON.stringify(compiled.issues));
    const sim = createSimulation(compiled.engineModel, {
      seed: 1,
      horizon: 100_000,
      history: DEFAULT_HISTORY,
      motion: DEFAULT_MOTION,
    });
    sim.advanceTo(100_000);
    const w = sim.motion({ fromMs: 0 }).walks;
    if (!w) throw new Error("no walks");
    const rows = w.id.map((_, i) => [
      w.places[w.from[i] as number],
      w.places[w.to[i] as number],
      w.startMs[i],
      w.endMs[i],
    ]);
    expect(rows).toEqual([
      ["fleet", "pickup", 0, 8_000],
      ["pickup", "dropoff", 8_000, 31_000],
      ["dropoff", "fleet", 31_000, 59_000],
    ]);
  });
});

/**
 * Three AMRs serve exponential arrivals on a loop with zone control and batteries. The hash of
 * five replications' outcomes is pinned: the same seed gives the same bits on every runtime.
 * Update it only for an intended change to fleet behaviour.
 */
describe("fleet golden", () => {
  const loop: ProjectInput = withModel(fleetZoneBlocking.project, (o) => {
    if (o.kind === "fleet")
      return {
        ...o,
        vehicles: 3,
        vehicle: { kind: "preset", preset: "amr" },
        parking: "home",
        battery: { usePerKm: 10, chargeRate: 240, chargers: 1 },
      };
    if (o.kind === "source") {
      const { maxArrivals: _, ...rest } = o;
      return { ...rest, interarrival: exponential(60) };
    }
    if (o.kind === "fleetTransport") return { ...o, loadTime: exponential(10) };
    return o;
  });
  const settings = {
    ...loop,
    runSettings: { ...loop.runSettings, horizon: { value: 8, unit: "h" } },
  };
  // One way round: east along y = 0 past the pickup (20,0) to the drop-off (40,0), back west
  // along y = 10. A two-way aisle would deadlock vehicles driving home against loaded ones.
  const corners = [
    [0, 0],
    [20, 0],
    [40, 0],
    [40, 10],
    [20, 10],
    [0, 10],
  ] as const;
  const layout: LayoutInput = {
    schemaVersion: 2,
    units: "m",
    objects: fleetZoneBlocking.layout?.objects ?? {},
    networks: [
      {
        id: "loop",
        name: "Loop",
        nodes: corners.map(([x, y], i) => ({ id: `n${i}`, x, y })),
        segments: corners.map((_, i) => ({
          id: `s${i}`,
          kind: "path" as const,
          from: `n${i}`,
          to: `n${(i + 1) % corners.length}`,
          direction: "forward" as const,
        })),
      },
    ],
  };

  it("conserves entities and reproduces its golden replications for seed 42", () => {
    const reps = outcomes(settings as ProjectInput, layout, 5);
    for (const r of reps) {
      expect(r.status === "failed" ? r.error : "completed").toBe("completed");
      if (r.status === "completed") expect(r.result.conservation.balanced).toBe(true);
    }
    const hash = createHash("sha256").update(JSON.stringify(reps)).digest("hex");
    // Changed when zoned fleets began sending vehicles on their way home to new pickups
    // (fleetRedirectZones); with that rule off the old hash, 894843b6…, comes back.
    expect(hash).toBe("0db624d91eeaa347117551b65c87abbba2086cf7c455be9a8668f8b4e5997056");
  });
});
