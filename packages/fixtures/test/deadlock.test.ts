import {
  Layout,
  type LayoutInput,
  ObjectId,
  Project,
  type ProjectInput,
  TorvelError,
} from "@torvel/contracts";
import { createSimulation } from "@torvel/engine";
import { compile } from "@torvel/model";
import { describe, expect, it } from "vitest";
import { chain, constant, finite, PART, project, seconds } from "../src/dsl.ts";

// One wait-for graph for every kind of blocking (docs/simulation-semantics.md, "Deadlock"):
// loops that mix queues, Services, Seize units, belts and vehicles stop the run with error
// `deadlock`, naming each step of the loop, instead of staying blocked in silence.

type Objects = NonNullable<ProjectInput["model"]>["objects"];
type Connections = NonNullable<ProjectInput["model"]>["connections"];

const SOURCE = {
  kind: "source",
  id: "src",
  name: "Src",
  entityType: "part",
  interarrival: constant(1),
};

const loop = (objects: object[], connections: object[], schedules: object[] = []) =>
  project(
    "loop",
    {
      entityTypes: PART,
      objects: [SOURCE, ...objects, { kind: "sink", id: "exit", name: "Exit" }] as Objects,
      connections: connections as Connections,
      ...(schedules.length === 0
        ? {}
        : { schedules: schedules as NonNullable<ProjectInput["model"]>["schedules"] }),
    },
    { horizon: seconds(600) },
  );

/** The queue and Service of the first loop, with `svc` extended: the loop locks at 4 s. */
const serviceLoop = (svc: object, q: object = {}, schedules: object[] = []) =>
  loop(
    [
      { kind: "queue", id: "q", name: "q", capacity: finite(3), ...q },
      { kind: "processor", id: "svc", name: "svc", processTime: constant(1), ...svc },
      back("again", "q"),
    ],
    [...chain("src", "q", "svc", "again"), ...chain("again", "q"), ...chain("again", "exit")],
    schedules,
  );

/** Every entity goes back round the loop; the default output is never taken. */
const back = (id: string, to: string) => ({
  kind: "router",
  id,
  name: id,
  rule: { kind: "condition", cases: [{ when: "true", to }], default: "exit" },
});

const m = (value: number) => ({ value, unit: "m" }) as const;
const belt = (id: string) => ({
  kind: "conveyor",
  id,
  name: id,
  length: m(4),
  speed: { value: 1, unit: "m/s" },
  itemLength: m(1),
  gap: m(1),
});

const BOX = { width: 2, depth: 2, height: 1 };
const FLOOR: LayoutInput = {
  schemaVersion: 2,
  units: "m",
  objects: {
    fleet: { x: 0, y: 0, size: BOX },
    a: { x: 10, y: 0, size: BOX },
    b: { x: 20, y: 0, size: BOX },
  },
} as LayoutInput;

function runToError(input: ProjectInput, layout?: LayoutInput) {
  const compiled = compile(Project.parse(input), layout ? { layout: Layout.parse(layout) } : {});
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.issues));
  const sim = createSimulation(compiled.engineModel, { seed: 1, horizon: 600_000, warmup: 0 });
  let thrown: unknown;
  try {
    sim.runToHorizon();
  } catch (e) {
    thrown = e;
  }
  return { thrown, sim };
}

describe("deadlock", () => {
  it.each([
    [
      "a queue and a Service",
      loop(
        [
          { kind: "queue", id: "q", name: "q", capacity: finite(3) },
          { kind: "processor", id: "svc", name: "svc", processTime: constant(1) },
          back("again", "q"),
        ],
        [...chain("src", "q", "svc", "again"), ...chain("again", "q"), ...chain("again", "exit")],
      ),
      undefined,
      ['"q" waits for "svc"', '"svc" waits for "q"'],
    ],
    [
      "a belt and a queue",
      loop(
        [belt("a"), { kind: "queue", id: "q", name: "q", capacity: finite(2) }, back("again", "a")],
        [...chain("src", "a", "q", "again"), ...chain("again", "a"), ...chain("again", "exit")],
      ),
      undefined,
      ['"a" waits for "q"', '"q" waits for "a"'],
    ],
    [
      "units a Seize waits for, held by an entity waiting for room at it",
      loop(
        [
          { kind: "resourcePool", id: "op", name: "op", capacity: 1 },
          {
            kind: "seize",
            id: "take",
            name: "take",
            capacity: finite(1),
            resourceSets: [[{ pool: "op", quantity: 1 }]],
          },
          {
            kind: "delay",
            id: "walk",
            name: "walk",
            duration: constant(1.5),
            capacity: finite(1),
          },
          back("again", "take"),
        ],
        [
          ...chain("src", "take", "walk", "again"),
          ...chain("again", "take"),
          ...chain("again", "exit"),
        ],
      ),
      undefined,
      ['"take" waits for units of "op", held by "walk"', '"walk" waits for "take"'],
    ],
    [
      "a vehicle and two belts",
      loop(
        [
          {
            kind: "fleet",
            id: "fleet",
            name: "fleet",
            vehicles: 1,
            vehicle: { kind: "preset", preset: "agv" },
          },
          belt("a"),
          {
            kind: "fleetTransport",
            id: "carry",
            name: "carry",
            fleet: "fleet",
            capacity: finite(2),
          },
          belt("b"),
        ],
        [...chain("src", "a", "carry", "b", "a")],
      ),
      FLOOR,
      [
        '"a" waits for "carry"',
        '"carry" waits for vehicle 1 of "fleet"',
        'vehicle 1 of "fleet" waits for "b"',
        '"b" waits for "a"',
      ],
    ],
    [
      "a vehicle carrying two loads and two belts",
      loop(
        [
          {
            kind: "fleet",
            id: "fleet",
            name: "fleet",
            vehicles: 1,
            loads: 2,
            vehicle: { kind: "preset", preset: "agv" },
          },
          belt("a"),
          {
            kind: "fleetTransport",
            id: "carry",
            name: "carry",
            fleet: "fleet",
            capacity: finite(2),
          },
          belt("b"),
        ],
        [...chain("src", "a", "carry", "b", "a")],
      ),
      FLOOR,
      [
        '"a" waits for "carry"',
        '"carry" waits for vehicle 1 of "fleet"',
        'vehicle 1 of "fleet" waits for "b"',
        '"b" waits for "a"',
      ],
    ],
  ])("stops the run and names the loop: %s", (_name, input, layout, steps) => {
    const { thrown, sim } = runToError(input, layout);
    expect(thrown).toBeInstanceOf(TorvelError);
    const error = thrown as TorvelError;
    expect(error.code).toBe("deadlock");
    for (const s of steps) expect(error.message).toContain(s);
    expect(sim.results().objects[ObjectId.parse("exit")]?.entered ?? 0).toBe(0);
  });

  it("leaves a loop alone while anything in it can still move", () => {
    // The same queue and Service, but every other entity leaves: the loop never fills.
    const input = loop(
      [
        { kind: "queue", id: "q", name: "q", capacity: finite(10) },
        { kind: "processor", id: "svc", name: "svc", processTime: constant(0.2) },
        {
          kind: "router",
          id: "again",
          name: "again",
          rule: { kind: "roundRobin", to: ["q", "exit"] },
        },
      ],
      [...chain("src", "q", "svc", "again"), ...chain("again", "q"), ...chain("again", "exit")],
    );
    const { thrown } = runToError(input);
    expect(thrown).toBeUndefined();
  });

  // Anything ahead that may change a member keeps the loop running: a run stops only when
  // nothing can ever move again. These loops lock as the first one does, yet run to the end.
  it.each([
    [
      "a breakdown whose repair is ahead",
      serviceLoop({
        downtime: {
          timeBetweenFailures: constant(30),
          timeToRepair: constant(5),
          clock: "calendar",
          preemption: "resume",
        },
      }),
    ],
    [
      "a calendar whose next shift change is ahead",
      serviceLoop({ schedule: "day" }, {}, [
        {
          id: "day",
          name: "Day",
          cycle: seconds(60),
          shifts: [{ start: seconds(0), end: seconds(50) }],
          breaks: [],
          exceptions: [],
        },
      ]),
    ],
    [
      "a queue timeout that is still running",
      serviceLoop({}, { timeout: { kind: "leave", after: constant(20) } }),
    ],
  ])("runs on while something may still change the loop: %s", (_name, input) => {
    const { thrown, sim } = runToError(input);
    expect((thrown as Error | undefined)?.message).toBeUndefined();
    expect(sim.now).toBe(600_000);
  });

  it("stops the same loop once nothing ahead can change it", () => {
    const { thrown } = runToError(serviceLoop({}));
    expect((thrown as TorvelError).message).toMatch(/"svc" waits for "q"|"q" waits for "svc"/);
  });
});
