import {
  MotionStore,
  ObjectId,
  Project,
  type ProjectInput,
  type RailPose,
} from "@torvel/contracts";
import { createSimulation, DEFAULT_HISTORY, DEFAULT_MOTION } from "@torvel/engine";
import { compile } from "@torvel/model";
import { describe, expect, it } from "vitest";
import { constant } from "../src/dsl.ts";
import { RAIL_DEADLOCK, railCoupleDecouple, railLoadRunUnload } from "../src/reference/rail.ts";

function simulate(project: ProjectInput, horizon: number) {
  const compiled = compile(Project.parse(project));
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.issues));
  return createSimulation(compiled.engineModel, {
    seed: 1,
    horizon,
    traceLimit: 1000,
    history: DEFAULT_HISTORY,
    motion: DEFAULT_MOTION,
  });
}

const CARRY = ObjectId.parse("carry");
const T1 = ObjectId.parse("t1");
const T2 = ObjectId.parse("t2");

/** The latest pose of every train and standing cut. */
function standing(poses: readonly RailPose[]): RailPose[] {
  const last = new Map<string, RailPose>();
  for (const p of poses) last.set(p.key, p);
  return [...last.values()].filter((p) => !p.gone);
}

const objects = (p: ProjectInput) => (p.model?.objects ?? []) as Record<string, unknown>[];

/** The load fixture as a shuttle: three two-seat cars, parts every 7 s, round and round. */
const SHUTTLE: ProjectInput = {
  ...railLoadRunUnload.project,
  model: {
    ...railLoadRunUnload.project.model,
    objects: objects(railLoadRunUnload.project).map((o) => {
      if (o.kind === "train")
        return {
          ...o,
          cars: [{ count: 3, length: { value: 15, unit: "m" }, capacity: 2 }],
          itinerary: [
            { kind: "load", transport: "carry", until: "available" },
            { kind: "unload", transport: "carry" },
          ],
          repeat: true,
        };
      if (o.kind === "source") {
        const { maxArrivals: _, ...rest } = o;
        return { ...rest, interarrival: constant(7) };
      }
      if (o.kind === "railTransport")
        return { ...o, loadTime: constant(2), unloadTime: constant(1) };
      return o;
    }),
  } as ProjectInput["model"],
};

describe("rail conservation", () => {
  it("keeps every entity in = out + on track, and on board as many as the cars show", () => {
    const sim = simulate(SHUTTLE, 2_000_000);
    let unloaded = 0;
    for (let t = 1000; t < 2_000_000; t += 1000) {
      sim.advanceTo(t);
      const m = sim.results().objects;
      const carry = m[CARRY];
      const train = m[T1];
      if (!carry || !train) throw new Error("no metrics");
      const snap = sim.snapshot().objects;
      const inside = snap[CARRY]?.occupancy ?? -1;
      expect(carry.entered - carry.exited, `carry at ${t}`).toBe(inside);
      const aboard = snap[T1]?.occupancy ?? -1;
      const shown = standing(sim.motion({ fromMs: 0 }).rail?.poses ?? []).reduce(
        (n, p) => n + p.vehicles.reduce((k, v) => k + v.loaded, 0),
        0,
      );
      expect(aboard, `on board at ${t}`).toBe(train.entered - train.exited);
      expect(shown, `cars loaded at ${t}`).toBe(aboard);
      expect(aboard).toBeLessThanOrEqual(inside);
      unloaded = train.exited;
    }
    expect(unloaded).toBeGreaterThan(50);
  });

  it("keeps every car on the track through decoupling and coupling", () => {
    const sim = simulate(railCoupleDecouple.project, 200_000);
    const cars = () =>
      standing(sim.motion({ fromMs: 0 }).rail?.poses ?? []).reduce(
        (n, p) => n + p.vehicles.filter((v) => !v.loco).length,
        0,
      );
    for (let t = 0; t < 200_000; t += 500) {
      sim.advanceTo(t);
      expect(cars(), `cars at ${t}`).toBe(2);
    }
  });
});

describe("rail deadlock", () => {
  it("stops two trains head on, naming each and the track the other holds", () => {
    const sim = simulate(RAIL_DEADLOCK, 100_000);
    expect(() => sim.runToHorizon()).toThrow(
      expect.objectContaining({
        code: "deadlock",
        message: expect.stringMatching(
          /train "t[12]" waits for track "\w+", held by train "t[12]"; train "t[12]" waits for track "\w+", held by train "t[12]"/,
        ),
      }),
    );
    // It stopped at the instant both trains held: nothing ran on to the horizon.
    expect(sim.now).toBe(0);
    expect(sim.snapshot().objects[T1]?.state).toBe("blocked");
    expect(sim.snapshot().objects[T2]?.state).toBe("blocked");
  });
});

describe("rail motion", () => {
  it("merges windows into the same picture one read gives, and moves trains forward only", () => {
    const sim = simulate(SHUTTLE, 600_000);
    const windowed = new MotionStore();
    for (let t = 30_000; t <= 600_000; t += 30_000) {
      sim.advanceTo(t);
      windowed.merge(sim.motion({ fromMs: t - 30_000 }));
    }
    const whole = new MotionStore();
    whole.merge(sim.motion({ fromMs: 0 }));
    let last = { path: "", front: Number.NEGATIVE_INFINITY };
    let moved = 0;
    for (let t = 0; t <= 600_000; t += 250) {
      expect(windowed.rail.at(t), `at ${t}`).toEqual(whole.rail.at(t));
      const train = whole.rail.at(t).find((b) => b.key === "t1");
      if (!train) throw new Error(`no train at ${t}`);
      const path = train.path.join(" ");
      // Along one path the front never goes back; a reversal starts a new path.
      if (path === last.path)
        expect(train.front, `at ${t}`).toBeGreaterThanOrEqual(last.front - 1e-9);
      if (train.moving) moved++;
      last = { path, front: train.front };
    }
    expect(moved).toBeGreaterThan(100);
  });
});
