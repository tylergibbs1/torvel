import { describe, expect, it } from "vitest";
import { err, ok, session } from "./helpers.ts";

interface Step {
  envId: string;
  observation: {
    timeSeconds: number;
    kind: "route" | "dispatch";
    decisionPoint: string;
    options: {
      objectId: string;
      load: number;
      canAccept: boolean;
      vehicle?: number;
      travelSeconds?: number | null;
    }[];
  } | null;
  reward: number;
  done: boolean;
  info: { step: number; completed: number; throughputPerHour: number | null };
}

/** Arrivals every minute split between a fast station (1 min) and a slow one (3 min). */
async function twoStations(
  rule: { kind: string; to: string[] } = { kind: "external", to: ["fast", "slow"] },
) {
  const s = session();
  await ok(s, "project.new", { name: "Two stations" });
  const station = (id: string, minutes: number) => ({
    op: "add_object",
    object: {
      id,
      kind: "processor",
      name: id,
      capacity: 1,
      processTime: { kind: "uniform", min: minutes * 0.8, max: minutes * 1.2, unit: "min" },
    },
  });
  await ok(s, "model.apply", {
    expectedRevision: s.revision,
    ops: [
      { op: "add_entity_type", entityType: { id: "part", name: "Part" } },
      {
        op: "add_object",
        object: {
          id: "src",
          kind: "source",
          name: "Arrivals",
          entityType: "part",
          interarrival: { kind: "exponential", mean: 1.2, unit: "min" },
        },
      },
      {
        op: "add_object",
        object: { id: "q", kind: "queue", name: "Buffer", capacity: { kind: "unbounded" } },
      },
      { op: "add_object", object: { id: "pick", kind: "router", name: "Pick station", rule } },
      station("fast", 1),
      station("slow", 3),
      { op: "add_object", object: { id: "out", kind: "sink", name: "Done" } },
      { op: "connect", from: "src", to: "q" },
      { op: "connect", from: "q", to: "pick" },
      { op: "connect", from: "pick", to: "fast" },
      { op: "connect", from: "pick", to: "slow" },
      { op: "connect", from: "fast", to: "out" },
      { op: "connect", from: "slow", to: "out" },
    ],
  });
  return s;
}

type Policy = (o: NonNullable<Step["observation"]>) => number;

async function episode(s: ReturnType<typeof session>, seed: number, policy: Policy) {
  let step = await ok<Step>(s, "env.reset", { seed, horizon: { value: 4, unit: "h" } });
  const trace: Step[] = [step];
  while (step.observation !== null) {
    step = await ok<Step>(s, "env.step", { envId: step.envId, action: policy(step.observation) });
    trace.push(step);
  }
  return trace;
}

/** Fast station when it is free, else the slow one when free, else wait for the fast one. */
const freeFirst: Policy = (o) => {
  const free = o.options.findIndex((x) => x.canAccept);
  return Math.max(0, free);
};

/**
 * Two AGVs at home (0,0) with external dispatch carry a part a minute from the pickup (10,0) to
 * the drop-off (20,0). An AGV (1 m/s, 0.25 and 0.5 m/s²) needs 2 + 1 m to speed up and brake,
 * so 10 m takes 1/0.25 + 1/0.5 + (10 - 3)/1 = 13 s.
 */
async function twoAgvs() {
  const s = session();
  await ok(s, "project.new", { name: "Two AGVs" });
  const at = (objectId: string, x: number) => ({
    op: "set_layout",
    objectId,
    placement: { x, y: 0, size: { width: 2, depth: 2, height: 1 } },
  });
  await ok(s, "model.apply", {
    expectedRevision: s.revision,
    ops: [
      { op: "add_entity_type", entityType: { id: "part", name: "Part" } },
      {
        op: "add_object",
        object: {
          id: "agvs",
          kind: "fleet",
          name: "AGVs",
          vehicles: 2,
          vehicle: { kind: "preset", preset: "agv" },
          dispatch: { kind: "external" },
        },
      },
      {
        op: "add_object",
        object: {
          id: "src",
          kind: "source",
          name: "Pickup",
          entityType: "part",
          interarrival: { kind: "constant", value: 1, unit: "min" },
        },
      },
      {
        op: "add_object",
        object: { id: "carry", kind: "fleetTransport", name: "Carry", fleet: "agvs" },
      },
      { op: "add_object", object: { id: "out", kind: "sink", name: "Drop-off" } },
      { op: "connect", from: "src", to: "carry" },
      { op: "connect", from: "carry", to: "out" },
      at("agvs", 0),
      at("src", 10),
      at("out", 20),
    ],
  });
  return s;
}

describe("env with fleet dispatch", () => {
  it("stops at each request with the fleet's vehicles and their empty drive times", async () => {
    const s = await twoAgvs();
    const first = await ok<Step>(s, "env.reset", { seed: 1, horizon: { value: 1, unit: "h" } });
    expect(first.observation).toMatchObject({
      kind: "dispatch",
      decisionPoint: "agvs",
      options: [
        { objectId: "agvs", vehicle: 1, travelSeconds: 13, canAccept: true },
        { objectId: "agvs", vehicle: 2, travelSeconds: 13, canAccept: true },
      ],
    });
    // Vehicle 2 carries it (13 s out, 13 s loaded) and is home again at 26 + 23 = 49 s.
    const second = await ok<Step>(s, "env.step", { envId: first.envId, action: 1 });
    expect(second.observation?.timeSeconds).toBe(60);
    expect(second.observation?.options.map((o) => o.travelSeconds)).toEqual([13, 13]);
  });

  it("plays the same episode for the same actions, and counts every part carried", async () => {
    const s = await twoAgvs();
    const strip = (t: Step[]) => t.map(({ envId: _, ...rest }) => rest);
    const a = strip(await episode(s, 1, () => 0));
    expect(strip(await episode(s, 1, () => 0))).toEqual(a);
    // One part a minute for 4 h; the last ones are still on their way at the horizon.
    const last = a.at(-1);
    expect(last?.info.completed).toBeGreaterThanOrEqual(238);
    expect(a.reduce((n, t) => n + t.reward, 0)).toBe(last?.info.completed);
  });
});

describe("env.reset / env.step", () => {
  it("stops at each decision with the router's options", async () => {
    const s = await twoStations();
    const first = await ok<Step>(s, "env.reset", { seed: 1, horizon: { value: 1, unit: "h" } });
    expect(first.done).toBe(false);
    expect(first.observation?.decisionPoint).toBe("pick");
    expect(first.observation?.options.map((o) => o.objectId)).toEqual(["fast", "slow"]);
    expect(first.observation?.options.every((o) => o.canAccept)).toBe(true);
  });

  it("gives the same episode for the same seed and actions", async () => {
    const s = await twoStations();
    const strip = (t: Step[]) => t.map(({ envId: _, ...rest }) => rest);
    const a = strip(await episode(s, 5, freeFirst));
    const b = strip(await episode(s, 5, freeFirst));
    expect(b).toEqual(a);
    expect(a.length).toBeGreaterThan(100);
    const c = strip(await episode(s, 6, freeFirst));
    expect(c).not.toEqual(a);
  });

  it("rewards a better policy with more completions", async () => {
    const s = await twoStations();
    const smart = (await episode(s, 2, freeFirst)).at(-1);
    const slowOnly = (await episode(s, 2, () => 1)).at(-1);
    expect(smart?.done).toBe(true);
    // Arrivals at 50/h: the slow station alone serves 20/h; both together keep up.
    expect(smart?.info.throughputPerHour).toBeGreaterThan(40);
    expect(slowOnly?.info.throughputPerHour).toBeLessThan(22);
    const rewards = (await episode(s, 2, freeFirst)).reduce((a, t) => a + t.reward, 0);
    expect(rewards).toBe(smart?.info.completed);
  });

  it("rejects an action outside the options and a step after the end", async () => {
    const s = await twoStations();
    const first = await ok<Step>(s, "env.reset", { seed: 1, horizon: { value: 1, unit: "h" } });
    expect((await err(s, "env.step", { envId: first.envId, action: 2 })).code).toBe(
      "invalid_input",
    );
    const trace = await episode(s, 1, freeFirst);
    const done = trace.at(-1) as Step;
    expect((await err(s, "env.step", { envId: done.envId, action: 0 })).code).toBe("invalid_input");
    expect((await err(s, "env.step", { envId: "env_missing", action: 0 })).code).toBe("not_found");
  });

  it("needs an external router, and ordinary runs route it round-robin", async () => {
    const plain = await twoStations({ kind: "roundRobin", to: ["fast", "slow"] });
    expect((await err(plain, "env.reset", {})).code).toBe("invalid_input");
    const s = await twoStations();
    const run = await ok<{ status: string }>(s, "simulation.start", {
      replications: 2,
      horizon: { value: 2, unit: "h" },
      warmup: { value: 0, unit: "s" },
      wait: true,
    });
    expect(run.status).toBe("completed");
  });
});
