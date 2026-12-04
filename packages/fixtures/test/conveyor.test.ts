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
import { chain, constant, PART, project, seconds } from "../src/dsl.ts";
import {
  conveyorAccumulationSpacing,
  conveyorDivertCondition,
  conveyorMergeFirstCome,
  conveyorTurntableCycle,
} from "../src/reference/conveyors.ts";

// Conveyors beyond the hand-calculated fixtures in src/reference/conveyors.ts:
// conservation at every instant, the event bound, spacing, transfer caps and validation.

function simulate(input: ProjectInput, horizonMs: number, layout?: LayoutInput) {
  const compiled = compile(Project.parse(input), layout ? { layout: Layout.parse(layout) } : {});
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.issues));
  return {
    compiled,
    sim: createSimulation(compiled.engineModel, { seed: 1, horizon: horizonMs, warmup: 0 }),
  };
}

const issuesOf = (input: ProjectInput, layout?: LayoutInput) => {
  const compiled = compile(Project.parse(input), layout ? { layout: Layout.parse(layout) } : {});
  return compiled.ok ? [] : compiled.issues.filter((i) => i.severity === "error");
};

const m = (value: number) => ({ value, unit: "m" }) as const;
const belt = (id: string, length: number | "drawn", extra: object = {}) => ({
  kind: "conveyor" as const,
  id,
  name: id,
  length: length === "drawn" ? length : m(length),
  speed: { value: 1, unit: "m/s" as const },
  itemLength: m(1),
  gap: m(1),
  ...extra,
});
const line = (objects: object[], connections = chain("src", "belt", "exit")): ProjectInput =>
  project(
    "line",
    {
      entityTypes: PART,
      objects: [
        {
          kind: "source",
          id: "src",
          name: "Src",
          entityType: "part",
          interarrival: constant(1),
          maxArrivals: 5,
        },
        ...objects,
        { kind: "sink", id: "exit", name: "Exit" },
      ] as NonNullable<ProjectInput["model"]>["objects"],
      connections,
    },
    { horizon: seconds(100) },
  );

describe("conveyors", () => {
  it("conserves items at every instant: entered = exited + on the belt or device", () => {
    for (const fixture of [
      conveyorMergeFirstCome,
      conveyorDivertCondition,
      conveyorTurntableCycle,
    ]) {
      const { compiled, sim } = simulate(fixture.project, 120_000);
      const ids = compiled.model.objects
        .filter((o) => o.kind === "conveyor" || o.kind === "transfer")
        .map((o) => o.id);
      for (let t = 0; t <= 120_000; t += 500) {
        sim.advanceTo(t);
        const snap = sim.snapshot();
        const results = sim.results();
        expect(results.conservation.balanced).toBe(true);
        for (const id of ids) {
          const metrics = results.objects[id];
          const inside = snap.entities.filter((e) => e.objectId === id).length;
          expect(metrics?.entered, `${fixture.id} ${id} at ${t}`).toBe(
            (metrics?.exited ?? 0) + inside,
          );
          expect(snap.objects[id]?.occupancy).toBe(inside);
        }
      }
    }
  });

  it("queues items exactly one pitch apart behind a blocked end", () => {
    const { sim } = simulate(conveyorAccumulationSpacing.project, 60_000);
    sim.advanceTo(30_000);
    const onBelt = sim.snapshot().entities.filter((e) => e.objectId === "belt");
    expect(onBelt.map((e) => e.progress)).toEqual([1, 0.8, 0.6, 0.4, 0.2, 0]);
    expect(onBelt[0]?.activity).toBe("blocked");
  });

  it("schedules a bounded number of events per item on a 1,000-item belt", () => {
    const items = 1000;
    const input = project(
      "long belt",
      {
        entityTypes: PART,
        objects: [
          {
            kind: "source",
            id: "src",
            name: "Src",
            entityType: "part",
            interarrival: constant(1),
            maxArrivals: items,
          },
          // 2,000 m at 1 m/s, pitch 2 m: room for 1,001 items, which queue behind a slow pack.
          belt("belt", 2000),
          { kind: "processor", id: "pack", name: "Pack", processTime: constant(2.5) },
          { kind: "sink", id: "exit", name: "Exit" },
        ],
        connections: chain("src", "belt", "pack", "exit"),
      },
      { horizon: seconds(10_000) },
    );
    const { sim } = simulate(input, 10_000_000);
    let most = 0;
    while (sim.step())
      if (sim.eventCount % 997 === 0)
        most = Math.max(most, sim.snapshot().objects[ObjectId.parse("belt")]?.occupancy ?? 0);
    expect(sim.results().system.completions).toBe(items);
    expect(most).toBeGreaterThan(300);
    // Source, belt, pack and sink together; a stepped belt would need millions.
    expect(sim.eventCount / items).toBeLessThan(10);
  });

  it("caps a right-angle transfer at 3600 / turn time per hour", () => {
    const input = project(
      "transfer cap",
      {
        entityTypes: PART,
        objects: [
          {
            kind: "source",
            id: "src",
            name: "Src",
            entityType: "part",
            interarrival: constant(1),
          },
          belt("feed", 2, { itemLength: m(0.5), gap: m(0.5) }),
          {
            kind: "transfer",
            id: "xfer",
            name: "Transfer",
            device: "rightAngle",
            passTime: seconds(1),
            turnTime: seconds(4),
          },
          { kind: "sink", id: "exit", name: "Exit" },
        ],
        connections: chain("src", "feed", "xfer", "exit"),
      },
      { horizon: { value: 1, unit: "h" } },
    );
    const { sim } = simulate(input, 3_600_000);
    sim.runToHorizon();
    // Takes items at 2, 6, 10, ...; they leave at 6 + 4k: 899 in the hour, 900 a full hour on.
    expect(sim.results().objects[ObjectId.parse("xfer")]?.exited).toBe(899);
  });

  it("takes a drawn length from the layout: straights plus radius times angle", () => {
    const layout: LayoutInput = {
      schemaVersion: 2,
      units: "m",
      belts: [
        {
          id: "belt",
          start: { x: 0, y: 0 },
          pieces: [
            { kind: "straight", length: 6 },
            { kind: "curve", radius: 2, angle: 90 },
          ],
        },
      ],
    };
    const input = line([belt("belt", "drawn")]);
    const { compiled, sim } = simulate(input, 100_000, layout);
    sim.runToHorizon();
    // 6 + 2 * pi / 2 = 9.14159 m at 1 m/s: 9142 ms, rounded half to even.
    expect(sim.results().objects[ObjectId.parse("belt")]?.timeInObject?.mean).toBeCloseTo(9.142, 6);
    const redrawn = {
      ...layout,
      belts: [{ id: "belt", start: { x: 0, y: 0 }, pieces: [{ kind: "straight", length: 7 }] }],
    } as LayoutInput;
    const again = compile(Project.parse(input), { layout: Layout.parse(redrawn) });
    expect(again.ok && again.modelHash).not.toBe(compiled.modelHash);
  });

  /** Every item goes round the loop and the source keeps merging more in, until it locks. */
  const loop = (devices: object[], connections: object[]) =>
    project(
      "loop",
      {
        entityTypes: PART,
        objects: [
          {
            kind: "source",
            id: "src",
            name: "Src",
            entityType: "part",
            interarrival: constant(1),
          },
          ...devices,
          { kind: "sink", id: "exit", name: "Exit" },
        ] as NonNullable<ProjectInput["model"]>["objects"],
        connections: connections as NonNullable<ProjectInput["model"]>["connections"],
      },
      { horizon: seconds(600) },
    );
  const back = { kind: "condition", cases: [{ when: "true", to: "a" }], default: "exit" };

  it.each([
    [
      "two belts",
      loop(
        [belt("a", 4), belt("b", 4, { divert: back })],
        [...chain("src", "a", "b", "a"), ...chain("b", "exit")],
      ),
      ['"a" waits for "b"', '"b" waits for "a"'],
    ],
    [
      "a belt, a fixed-spacing belt and a turntable",
      loop(
        [
          belt("a", 4),
          belt("b", 4, { belt: { kind: "nonAccumulating", stations: [] } }),
          {
            kind: "transfer",
            id: "turn",
            name: "Turn",
            device: "turntable",
            passTime: seconds(1),
            turnTime: seconds(2),
            divert: back,
          },
        ],
        [...chain("src", "a", "b", "turn", "a"), ...chain("turn", "exit")],
      ),
      ['"a" waits for "b"', '"b" waits for "turn"', '"turn" waits for "a"'],
    ],
  ])("stops with a deadlock naming the loop: %s", (_name, input, waits) => {
    const { sim } = simulate(input, 600_000);
    let thrown: unknown;
    try {
      sim.runToHorizon();
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(TorvelError);
    const error = thrown as TorvelError;
    expect(error.code).toBe("deadlock");
    for (const w of waits) expect(error.message).toContain(w);
    expect(sim.results().objects[ObjectId.parse("exit")]?.entered ?? 0).toBe(0);
  });

  it("refuses what cannot run, naming the conveyor", () => {
    const codes = (input: ProjectInput, layout?: LayoutInput) =>
      issuesOf(input, layout).map((i) => [i.code, i.objectId]);
    expect(codes(line([belt("belt", "drawn")]))).toEqual([["invalid_conveyor", "belt"]]);
    expect(
      codes(
        line([
          belt("belt", 10, {
            belt: { kind: "accumulating", stations: [{ position: m(12), time: constant(1) }] },
          }),
        ]),
      ),
    ).toEqual([["invalid_conveyor", "belt"]]);
    expect(
      codes(
        line(
          [belt("belt", 10), { kind: "sink", id: "other", name: "Other" }],
          [...chain("src", "belt", "exit"), ...chain("belt", "other")],
        ),
      ),
    ).toEqual([["multiple_outputs", "belt"]]);
    expect(
      codes(line([belt("belt", 10, { merge: { kind: "priority", order: ["nobody"] } })])),
    ).toEqual([["invalid_conveyor", "belt"]]);
  });
});
