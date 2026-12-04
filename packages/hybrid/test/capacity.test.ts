import { type ObjectId, Project, type ProjectInput } from "@torvel/contracts";
import { planRun } from "@torvel/model";
import { describe, expect, it } from "vitest";
import { HybridModel, type HybridModelInput, prepareHybrid, runHybridModel } from "../src/index.ts";

const link = (from: string, to: string) => ({ id: `c_${from}_${to}`, from, to });

/** Orders every minute → queue → a 4-minute station → sink, for one hour. */
const project: ProjectInput = {
  schemaVersion: 1,
  name: "staffed",
  model: {
    entityTypes: [{ id: "part", name: "Part" }],
    objects: [
      {
        kind: "source",
        id: "src",
        name: "Orders",
        entityType: "part",
        interarrival: { kind: "constant", value: 1, unit: "min" },
      },
      { kind: "queue", id: "q", name: "Queue", capacity: { kind: "unbounded" } },
      {
        kind: "processor",
        id: "srv",
        name: "Station",
        processTime: { kind: "constant", value: 4, unit: "min" },
      },
      { kind: "sink", id: "out", name: "Done" },
    ],
    connections: [link("src", "q"), link("q", "srv"), link("srv", "out")],
  },
  runSettings: { horizon: { value: 1, unit: "h" } },
};

const staffed = (staff: string): HybridModelInput => ({
  sd: {
    time: { start: 0, stop: 60, dt: 1, units: "minute" },
    auxes: [{ name: "staff", equation: staff }],
  },
  couplings: [{ kind: "capacity", object: "srv", units: "staff" }],
});

function plan() {
  const planned = planRun(Project.parse(project));
  if (!planned.ok) throw new Error(JSON.stringify(planned.issues));
  return planned.plan;
}

function run(input: HybridModelInput) {
  const p = plan();
  const prepared = prepareHybrid(HybridModel.parse(input), p.engineModel, p.settings.horizon);
  if (!prepared.ok) throw new Error(JSON.stringify(prepared.issues));
  return runHybridModel(prepared.prepared, { seed: 1, horizon: p.settings.horizon });
}

const completed = (r: ReturnType<typeof run>) => r.process.objects["out" as ObjectId]?.entered;

describe("an SD variable as a station's capacity", () => {
  it("matches a fixed capacity when the variable is constant", () => {
    // One slot: a job every 4 minutes. Four slots keep up with the orders.
    expect(completed(run(staffed("1")))).toBe(completed(run({ couplings: [] })));
    expect(run(staffed("4")).process.objects["srv" as ObjectId]?.utilization?.capacity).toBe(4);
    expect(completed(run(staffed("4")))).toBeGreaterThan(completed(run(staffed("1"))) ?? 0);
  });

  it("rounds half to even and keeps at least one slot", () => {
    expect(completed(run(staffed("2.5")))).toBe(completed(run(staffed("2"))));
    expect(completed(run(staffed("-3")))).toBe(completed(run(staffed("1"))));
  });

  it("takes effect at the step boundary where the variable changes", () => {
    // 4 slots from minute 30: the second half runs at the orders' pace.
    const late = completed(run(staffed("1 + STEP(3, 30)"))) ?? 0;
    expect(late).toBeGreaterThan(completed(run(staffed("1"))) ?? 0);
    expect(late).toBeLessThan(completed(run(staffed("4"))) ?? 0);
  });

  it("refuses an object that has no capacity, or two couplings for one object", () => {
    const p = plan();
    const check = (input: HybridModelInput) => {
      const r = prepareHybrid(HybridModel.parse(input), p.engineModel, p.settings.horizon);
      return r.ok ? [] : r.issues.map((i) => i.message);
    };
    expect(
      check({ ...staffed("1"), couplings: [{ kind: "capacity", object: "q", units: "staff" }] }),
    ).toEqual(["q is not a processor or resource pool of the process model"]);
    const twice = staffed("1").couplings ?? [];
    expect(check({ ...staffed("1"), couplings: [...twice, ...twice] })).toEqual([
      "srv already has its capacity set",
    ]);
  });
});
