import {
  Layout,
  type LayoutInput,
  MotionStore,
  ObjectId,
  Project,
  type ProjectInput,
} from "@torvel/contracts";
import {
  type Aisles,
  aisleDistance,
  createSimulation,
  DEFAULT_HISTORY,
  DEFAULT_MOTION,
  type Stop,
  tourLength,
} from "@torvel/engine";
import { compile, validateModel } from "@torvel/model";
import { describe, expect, it } from "vitest";
import { constant, exponential } from "../src/dsl.ts";
import { STORAGE_FIXTURES } from "../src/reference/storage.ts";
import { completedReplications, run } from "./helpers.ts";

const fixture = (id: string) => {
  const f = STORAGE_FIXTURES.find((x) => x.id === id);
  if (f?.kind !== "deterministic") throw new Error(`${id} missing`);
  return f;
};

function simulate(project: ProjectInput, layout?: LayoutInput, seed = 1) {
  const compiled = compile(Project.parse(project), layout ? { layout: Layout.parse(layout) } : {});
  if (!compiled.ok) throw new Error(compiled.issues.map((i) => i.message).join("\n"));
  return createSimulation(compiled.engineModel, {
    seed,
    horizon: 400_000,
    warmup: 0,
    history: DEFAULT_HISTORY,
    motion: DEFAULT_MOTION,
  });
}

const withObject = (p: ProjectInput, id: string, edit: object): ProjectInput => ({
  ...p,
  model: {
    ...p.model,
    objects: (p.model?.objects ?? []).map((o) => (o.id === id ? { ...o, ...edit } : o)),
  } as ProjectInput["model"],
});

describe("picking tours", () => {
  // The fixture's grid: four aisles 4 m apart, 10 m long; lines from its table.
  const grid: Aisles = { x: [0, 4, 8, 12], length: 10 };
  const lines: Stop[] = [
    { aisle: 0, y: 1.5 },
    { aisle: 0, y: 3.5 },
    { aisle: 0, y: 5.5 },
    { aisle: 2, y: 4.5 },
    { aisle: 3, y: 7.5 },
  ];

  /** The shortest closed tour from the depot over every visit order. */
  function optimum(stops: readonly Stop[]): number {
    const depot: Stop = { aisle: 0, y: 0 };
    let best = Number.POSITIVE_INFINITY;
    const visit = (at: Stop, left: readonly Stop[], sum: number) => {
      if (sum >= best) return;
      if (left.length === 0) {
        best = Math.min(best, sum + aisleDistance(grid, at, depot));
        return;
      }
      for (const [i, s] of left.entries())
        visit(s, [...left.slice(0, i), ...left.slice(i + 1)], sum + aisleDistance(grid, at, s));
    };
    visit(depot, stops, 0);
    return best;
  }

  it("gives each heuristic its hand-worked length, none shorter than the optimum", () => {
    expect(optimum(lines)).toBe(49);
    expect(tourLength("sShape", grid, lines)).toBe(59);
    expect(tourLength("largestGap", grid, lines)).toBe(53);
    expect(tourLength("nearestNeighbour", grid, lines)).toBe(55);
  });

  it("never beats the brute-force optimum on any small order", () => {
    // Every order of up to four lines on a 4 × 3 grid of bays.
    const cells: Stop[] = [];
    for (let a = 0; a < 4; a++) for (const y of [1.5, 5, 8.5]) cells.push({ aisle: a, y });
    for (let mask = 1; mask < 1 << cells.length; mask++) {
      const order = cells.filter((_, i) => mask & (1 << i));
      if (order.length > 4) continue;
      const best = optimum(order);
      for (const r of ["sShape", "largestGap", "nearestNeighbour"] as const)
        expect(tourLength(r, grid, order), `${r} ${JSON.stringify(order)}`).toBeGreaterThanOrEqual(
          best - 1e-9,
        );
    }
  });

  it("batches two orders into one tour", () => {
    const f = fixture("storage-tour-s-shape");
    const batched = withObject(f.project, "pick", { batch: { size: 2 } });
    const [rep] = completedReplications(
      run(withObject(batched, "src", { maxArrivals: 2, interarrival: constant(1) })),
    );
    // Both orders name o1, so the tour visits the same five lines once: 59 m after the second
    // order arrives at 1 s.
    const finishes = (rep?.trace?.entries ?? []).filter(
      (t) => t.kind === "finish" && t.objectId === "pick",
    );
    expect(finishes.map((t) => [t.timeMs, t.entityId])).toEqual([
      [60_000, 0],
      [60_000, 2],
    ]);
  });
});

const RACK = ObjectId.parse("rack");
// biome-ignore lint/suspicious/noExplicitAny: fixture objects read as plain JSON here.
type Json = any;

describe("rack conservation", () => {
  // Two units on double-deep slots can work one slot at once unless the rack keeps them apart.
  it.each([
    ["one unit, single deep, random", 1, "single", 8, "random", "wait"],
    ["two units, double deep, nearest", 2, "double", 16, "nearest", "wait"],
    ["two units, double deep, relocating", 2, "double", 16, "random", "relocate"],
  ] as const)(
    "holds stored = in - out at every event: %s",
    (_name, units, deep, slots, putAway, blocked) => {
      const f = fixture("storage-put-away-nearest");
      const rack = f.project.model?.objects?.find((o) => o.id === "rack") as Record<string, Json>;
      const busy = withObject(
        withObject(f.project, "rack", {
          putAway: { kind: putAway },
          blocked,
          dwell: exponential(5),
          structure: { ...rack.structure, deep },
          handling: { ...rack.handling, units },
        }),
        "src",
        { interarrival: exponential(1.5), maxArrivals: 120 },
      );
      const sim = simulate(busy, undefined, 7);
      let steps = 0;
      while (sim.step()) {
        const r = sim.results().objects[RACK];
        const snap = sim.snapshot();
        const stored = snap.objects[RACK]?.occupancy;
        expect((r?.entered ?? 0) - (r?.exited ?? 0)).toBe(stored);
        expect(snap.entities.filter((e) => e.objectId === RACK).length).toBe(stored);
        expect(stored).toBeLessThanOrEqual(slots);
        steps++;
      }
      expect(steps).toBeGreaterThan(200);
      expect(sim.results().conservation.balanced).toBe(true);
    },
  );
});

describe("motion", () => {
  it("records the slot each load took, in address order", () => {
    const f = fixture("storage-put-away-class");
    const sim = simulate(f.project);
    sim.runToHorizon();
    const m = sim.motion({ fromMs: 0 });
    const rack = m.objects.indexOf("rack" as (typeof m.objects)[number]);
    const spots = m.id.flatMap((_, i) => (m.object[i] === rack ? [m.spot?.[i]] : []));
    expect(spots).toEqual([4, 0, 2, 1, 3]);
  });

  it("starts a new stay in the new slot when a load is relocated", () => {
    const sim = simulate(fixture("storage-blocked-relocate").project);
    sim.runToHorizon();
    const m = sim.motion({ fromMs: 0 });
    const rack = m.objects.indexOf("rack" as (typeof m.objects)[number]);
    const stays = m.id.flatMap((_, i) =>
      m.object[i] === rack ? [[m.entity[i], m.inMs[i], m.spot?.[i]]] : [],
    );
    // p1 enters at 1 s into slot 0 and is set down in slot 2 at 27 s; p3 moves to slot 0 at 41 s.
    expect(stays).toEqual([
      [0, 0, 0],
      [1, 1000, 0],
      [2, 2000, 1],
      [3, 3000, 1],
      [1, 27_000, 2],
      [3, 41_000, 0],
    ]);
  });

  it("logs a crane's moves in its own metres", () => {
    const f = fixture("storage-crane-simultaneous");
    const sim = simulate(f.project, f.layout);
    sim.runToHorizon();
    const d = sim.motion({ fromMs: 0 }).devices;
    if (!d) throw new Error("no devices");
    const moves = d.id.map((_, i) => [d.startMs[i], d.endMs[i], [d.toX[i], d.toY[i], d.toZ[i]]]);
    // First job: to the pickup, hook down and up, to the drop, hook down and up.
    expect(moves.slice(0, 6)).toEqual([
      [0, 4000, [4, 2, 0]],
      [4000, 8000, [4, 2, -2]],
      [8000, 12_000, [4, 2, 0]],
      [12_000, 24_000, [16, 8, 0]],
      [24_000, 28_000, [16, 8, -2]],
      [28_000, 32_000, [16, 8, 0]],
    ]);
  });
});

describe("motion store", () => {
  it("says where each crane is at any time and keeps each stay's slot, across windows", () => {
    const f = fixture("storage-crane-simultaneous");
    const sim = simulate(f.project, f.layout);
    const store = new MotionStore();
    sim.advanceTo(20_000);
    store.merge(sim.motion({ fromMs: 0 }));
    sim.runToHorizon();
    store.merge(sim.motion({ fromMs: 20_000 }));
    // Halfway up from the pickup (8-12 s), then halfway to the drop (12-24 s).
    expect(store.devices.at(10_000)).toEqual([{ object: "crane", unit: 0, x: 4, y: 2, z: -1 }]);
    expect(store.devices.at(18_000)).toEqual([{ object: "crane", unit: 0, x: 10, y: 5, z: 0 }]);
    // Before its first move a crane stands where that move starts.
    expect(store.devices.at(0)).toEqual([{ object: "crane", unit: 0, x: 0, y: 0, z: 0 }]);

    const rack = fixture("storage-put-away-class");
    const rs = simulate(rack.project);
    const slots = new MotionStore();
    rs.advanceTo(12_000);
    slots.merge(rs.motion({ fromMs: 0 }));
    rs.runToHorizon();
    slots.merge(rs.motion({ fromMs: 12_000 }));
    const at = (o: string) => slots.objects.indexOf(o);
    const spots = [...Array(slots.count).keys()]
      .filter((s) => slots.object[s] === at("rack"))
      .map((s) => slots.spot[s]);
    expect(spots).toEqual([4, 0, 2, 1, 3]);
  });
});

describe("storage validation", () => {
  const issues = (p: ProjectInput, layout?: LayoutInput) =>
    validateModel(Project.parse(p).model, layout ? Layout.parse(layout) : undefined).filter(
      (i) => i.severity === "error",
    );

  it("names a tour row outside the rack", () => {
    const f = fixture("storage-tour-s-shape");
    const tables = f.project.model?.tables ?? [];
    const bad = {
      ...f.project,
      model: {
        ...f.project.model,
        tables: tables.map((t) => ({ ...t, rows: [...(t.rows ?? []), ["o1", 5, 1]] })),
      },
    } as ProjectInput;
    expect(issues(bad).map((i) => i.message)).toContain(
      'pickTour "pick": row 6 of its table names aisle outside 1..4 of the rack',
    );
  });

  it("needs a lift on the floor plan", () => {
    const lift = fixture("storage-lift");
    expect(issues(lift.project).map((i) => i.message)).toContain(
      'lift "lift" needs a floor plan: it serves placed objects',
    );
  });

  it("takes a zero handling, pick, setup or door time as none, not as a rounding slip", () => {
    const warned = (p: ProjectInput, layout?: LayoutInput) =>
      validateModel(Project.parse(p).model, layout ? Layout.parse(layout) : undefined)
        .filter((i) => i.code === "zero_duration")
        .map((i) => i.message);
    const tour = fixture("storage-tour-s-shape");
    const lift = fixture("storage-lift");
    expect(warned(tour.project)).toEqual([]);
    expect(
      warned(withObject(lift.project, "lift", { doorTime: { value: 0, unit: "s" } }), lift.layout),
    ).toEqual([]);
    // A time that rounds to nothing is still a slip worth naming.
    const slip = withObject(tour.project, "pick", { pickTime: { value: 0.0001, unit: "s" } });
    expect(warned(slip)).toEqual([
      'pickTour "pick" pickTime is always 0 ms after rounding to whole ticks',
    ]);
  });

  it("does not call what a crane serves under it a floor overlap", () => {
    const f = fixture("storage-crane-simultaneous");
    const layout = Layout.parse(f.layout);
    const all = validateModel(Project.parse(f.project).model, layout);
    expect(all.filter((i) => i.code === "layout_overlap")).toEqual([]);
  });

  it("refuses two cranes that cannot pass a drop inside the clearance", () => {
    const f = fixture("storage-two-cranes");
    const wide = withObject(f.project, "crane", { clearance: { value: 25, unit: "m" } });
    expect(issues(wide, f.layout).map((i) => i.code)).toContain("invalid_storage");
  });
});
