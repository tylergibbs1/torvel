import { type ObjectId, Project, type ProjectInput, TorvelError } from "@torvel/contracts";
import { createSimulation } from "@torvel/engine";
import { planRun } from "@torvel/model";
import { describe, expect, it } from "vitest";
import { HybridModel, type HybridModelInput, prepareHybrid, runHybridModel } from "../src/index.ts";

const link = (from: string, to: string) => ({ id: `c_${from}_${to}`, from, to });

/**
 * Six orders, one a minute → a three-place queue → a 4-minute station → every other part goes
 * back to the queue. With one slot the first part sent back (at 4 min) finds the queue full of
 * parts 2 to 4, and the station and the queue wait for each other. With ten slots every part
 * fits in the station, so the loop drains and all six leave.
 */
const project: ProjectInput = {
  schemaVersion: 1,
  name: "loop",
  model: {
    entityTypes: [{ id: "part", name: "Part" }],
    objects: [
      {
        kind: "source",
        id: "src",
        name: "Orders",
        entityType: "part",
        interarrival: { kind: "constant", value: 1, unit: "min" },
        maxArrivals: 6,
      },
      { kind: "queue", id: "q", name: "Queue", capacity: { kind: "finite", value: 3 } },
      {
        kind: "processor",
        id: "srv",
        name: "Station",
        processTime: { kind: "constant", value: 4, unit: "min" },
      },
      {
        kind: "router",
        id: "again",
        name: "Again",
        rule: { kind: "roundRobin", to: ["q", "out"] },
      },
      { kind: "sink", id: "out", name: "Done" },
    ],
    connections: [
      link("src", "q"),
      link("q", "srv"),
      link("srv", "again"),
      link("again", "q"),
      link("again", "out"),
    ],
  },
  runSettings: { horizon: { value: 2, unit: "h" } },
};

function plan() {
  const planned = planRun(Project.parse(project));
  if (!planned.ok) throw new Error(JSON.stringify(planned.issues));
  return planned.plan;
}

const staffed = (staff: string): HybridModelInput => ({
  sd: {
    time: { start: 0, stop: 120, dt: 1, units: "minute" },
    auxes: [{ name: "staff", equation: staff }],
  },
  couplings: [{ kind: "capacity", object: "srv", units: "staff" }],
});

function run(input: HybridModelInput) {
  const p = plan();
  const prepared = prepareHybrid(HybridModel.parse(input), p.engineModel, p.settings.horizon);
  if (!prepared.ok) throw new Error(JSON.stringify(prepared.issues));
  return runHybridModel(prepared.prepared, { seed: 1, horizon: p.settings.horizon });
}

const done = (r: ReturnType<typeof run>) => r.process.objects["out" as ObjectId]?.entered ?? 0;

describe("a loop system dynamics can still free", () => {
  it("locks for good on its own: the run stops with a deadlock", () => {
    const p = plan();
    const sim = createSimulation(p.engineModel, { seed: 1, horizon: p.settings.horizon });
    let thrown: unknown;
    try {
      sim.runToHorizon();
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(TorvelError);
    expect((thrown as TorvelError).code).toBe("deadlock");
    expect(sim.now).toBe(4 * 60_000);
  });

  it("runs on while the station's capacity follows an SD variable, which frees it later", () => {
    // One slot until minute 30, ten after: the loop locks at 4 min, then drains.
    const late = run(staffed("1 + STEP(9, 30)"));
    expect(done(late)).toBe(6);
    expect(late.process.objects["srv" as ObjectId]?.utilization?.capacity).toBe(10);
    // Freed before the end: nothing to warn of.
    expect(late.process.warnings).toBeUndefined();
  });

  it("runs on to the horizon for an SD variable that never frees it, and warns of the loop", () => {
    // The partner may resize the station at any time, so the run is not stopped; it says why
    // nothing finished instead of ending in silence.
    const stuck = run(staffed("1"));
    expect(done(stuck)).toBe(0);
    expect(stuck.process.warnings).toEqual([
      {
        kind: "openLoop",
        loop: ["srv", "q"],
        blockedFromSeconds: 240,
        resizable: ["srv"],
        message:
          'Loop "srv" → "q" → "srv" was blocked from 4 min to the end of the run; it was not ' +
          'stopped as a deadlock because the coupled model can resize "srv".',
      },
    ]);
  });
});
