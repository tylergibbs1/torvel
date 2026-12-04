import { BLOCK_STATES, RAMPS, sampleRamp } from "@torvel/ui";
import { describe, expect, it } from "vitest";
import { sampleDocument } from "../src/data/mock/sample-line.ts";
import type {
  BlockLive,
  BlockState,
  ExperimentResults,
  ModelDocument,
  RunFrame,
} from "../src/data/types.ts";
import {
  type ColourInput,
  colourField,
  connectionFlows,
} from "../src/workspace/colour-by/field.ts";
import {
  COLOUR_MODES,
  choiceFor,
  isColourChoice,
  resolveMode,
} from "../src/workspace/colour-by/modes.ts";

const STATES = ["busy", "idle", "blocked", "starved", "down", "setup", "offShift"] as const;
const share = (s: Partial<Record<BlockState, number>>) =>
  Object.fromEntries(STATES.map((k) => [k, s[k] ?? 0])) as Record<BlockState, number>;

function live(p: Partial<BlockLive> = {}): BlockLive {
  return {
    state: "busy",
    contents: 0,
    queued: 0,
    inUse: 0,
    capacity: 1,
    stateTime: share({ busy: 0.5, idle: 0.5 }),
    entered: 0,
    ...p,
  };
}

function frameFor(doc: ModelDocument, blocks: Record<string, Partial<BlockLive>>, time = 3600) {
  const all = Object.fromEntries(doc.order.map((id) => [id, live(blocks[id])]));
  return {
    status: "running",
    time,
    horizon: 28_800,
    warmup: 0,
    speed: 100,
    events: 0,
    blocks: all,
    entities: [],
    kpis: {
      throughputPerHour: 0,
      wip: 0,
      meanCycleTimeMin: null,
      utilization: 0,
      completed: 0,
      arrived: 0,
    },
  } satisfies RunFrame;
}

const kindOf = (doc: ModelDocument, kind: string) =>
  doc.order.find((id) => doc.blocks[id]?.kind === kind) as string;

function input(
  doc: ModelDocument,
  frame: RunFrame | null,
  results: ExperimentResults | null = null,
): ColourInput {
  return { doc, frame, results, compare: null, stateColour: (s) => `#${s.length}${s.length}0000` };
}

function deepFreeze<T>(o: T): T {
  if (o && typeof o === "object") {
    for (const v of Object.values(o)) deepFreeze(v);
    Object.freeze(o);
  }
  return o;
}

describe("colour by: modes", () => {
  it("auto is state while a run is live, clay otherwise; explicit choices stick", () => {
    expect(resolveMode("auto", true)).toBe("state");
    expect(resolveMode("auto", false)).toBe("none");
    expect(resolveMode("utilization", false)).toBe("utilization");
  });

  it("in split view the plan follows the scene's choice, so one legend explains both panes", () => {
    const by = { plan: "utilization", scene: "flow", process: "auto" } as const;
    expect(choiceFor("plan", by, false)).toBe("utilization");
    expect(choiceFor("plan", by, true)).toBe("flow");
    expect(choiceFor("process", by, true)).toBe("auto");
  });

  it("only known choices parse", () => {
    expect(isColourChoice("flow")).toBe(true);
    expect(isColourChoice("rainbow")).toBe(false);
    expect(isColourChoice(3)).toBe(false);
  });
});

describe("colour by: field", () => {
  const doc = sampleDocument();
  const proc = kindOf(doc, "processor");
  const queue = kindOf(doc, "queue");

  it("needs a run for live modes and says so", () => {
    for (const m of ["state", "utilization", "wip", "constraint", "flow"] as const) {
      const f = colourField(m, input(doc, null));
      expect(f.missing).toBe("run");
      expect(f.objects.size + f.paths.size).toBe(0);
    }
    expect(colourField("diff", input(doc, null)).missing).toBe("results");
  });

  it("utilization maps busy share onto the sequential ramp, servers only", () => {
    const f = colourField(
      "utilization",
      input(doc, frameFor(doc, { [proc]: { stateTime: share({ busy: 1 }) } })),
    );
    expect(f.objects.get(proc)).toMatchObject({ value: 1, colour: RAMPS.sequential.at(-1) });
    expect(f.objects.has(queue)).toBe(false);
    expect(f.legend).toMatchObject({ kind: "sequential", min: 0, max: 1, unit: "percent" });
  });

  it("WIP tints buffers by contents relative to the fullest and stacks one step per entity", () => {
    const f = colourField("wip", input(doc, frameFor(doc, { [queue]: { contents: 4 } })));
    expect(f.objects.get(queue)).toMatchObject({
      value: 4,
      stack: 4,
      colour: sampleRamp("sequential", 1),
    });
    expect(f.objects.has(proc)).toBe(false);
  });

  it("blocked vs starved is signed: blocked leans orange, starved blue, balance neutral", () => {
    const blocked = colourField(
      "constraint",
      input(doc, frameFor(doc, { [proc]: { stateTime: share({ blocked: 1 }) } })),
    );
    const starved = colourField(
      "constraint",
      input(doc, frameFor(doc, { [proc]: { stateTime: share({ starved: 1 }) } })),
    );
    expect(blocked.objects.get(proc)?.colour).toBe(RAMPS.diverging.at(-1));
    expect(starved.objects.get(proc)?.colour).toBe(RAMPS.diverging[0]);
  });

  it("scenario diff colours a block only where the paired 95% interval excludes zero", () => {
    const results = (base: number[], other: number[]) =>
      ({
        experiment: "e",
        kpis: [],
        replications: base.length,
        seeds: base.map((_, i) => i + 1),
        provenance: { revision: 1, modelHash: "h" },
        scenarios: [
          { scenario: "baseline", values: {}, busyByBlock: { [proc]: base } },
          { scenario: "s2", values: {}, busyByBlock: { [proc]: other } },
        ].map((s) => ({
          ...s,
          utilizationByBlock: [],
          wipSeries: [],
          feasibility: "unknown" as const,
        })),
      }) as unknown as ExperimentResults;
    // A large mean change whose paired differences straddle zero: not significant, neutral.
    const noisy = colourField("diff", input(doc, null, results([0.5, 0.5, 0.5], [0.9, 0.2, 0.9])));
    expect(noisy.objects.get(proc)?.value).toBeCloseTo(1 / 6);
    expect(noisy.objects.get(proc)?.colour).toBe(sampleRamp("diverging", 0.5));
    // A small but consistent change (common random numbers): significant, coloured.
    const steady = colourField(
      "diff",
      input(doc, null, results([0.5, 0.6, 0.55], [0.53, 0.63, 0.58])),
    );
    expect(steady.objects.get(proc)?.value).toBeCloseTo(0.03);
    expect(steady.objects.get(proc)?.colour).not.toBe(sampleRamp("diverging", 0.5));
    expect(steady.legend).toMatchObject({
      kind: "diverging",
      significance: { method: "holm", alpha: 0.05, size: 1 },
    });
    // One replication has no interval at all: neutral.
    const single = colourField("diff", input(doc, null, results([0.5], [0.9])));
    expect(single.objects.get(proc)?.colour).toBe(sampleRamp("diverging", 0.5));
  });

  it("flow attributes a connection from its single-exit source or single-entry target", () => {
    const d: ModelDocument = {
      ...doc,
      connections: [
        { id: "a", from: "s", fromPort: "out", to: "q" },
        { id: "b", from: "r", fromPort: "out", to: "x" },
        { id: "c", from: "r", fromPort: "out2", to: "y" },
        { id: "d", from: "x", fromPort: "out", to: "m" },
        { id: "e", from: "y", fromPort: "out", to: "m" },
      ] as never,
    };
    const frame = {
      ...frameFor(doc, {}, 1800),
      blocks: {
        s: live({ entered: 10, contents: 0 }),
        q: live({ entered: 10 }),
        r: live({ entered: 10 }),
        x: live({ entered: 6, contents: 1 }),
        y: live({ entered: 4, contents: 0 }),
        m: live({ entered: 9 }),
      },
    };
    const f = connectionFlows(d, frame);
    expect(f.get("a")).toBe(20);
    expect(f.get("b")).toBe(12);
    expect(f.get("c")).toBe(8);
    expect(f.get("d")).toBe(10);
    expect(f.get("e")).toBe(8);
  });

  it("flow colours and thickens every flowchart connector it can attribute, on the legend's scale", () => {
    const frame = frameFor(
      doc,
      Object.fromEntries(doc.order.map((id, i) => [id, { entered: 10 + i, contents: 0 }])),
    );
    const f = colourField("flow", input(doc, frame));
    const flows = connectionFlows(doc, frame);
    expect(f.connections.size).toBe(flows.size);
    const busiest = [...flows].sort((a, b) => b[1] - a[1])[0];
    if (!busiest) throw new Error("sample has flow");
    const max = f.legend?.kind === "sequential" ? f.legend.max : Number.NaN;
    const k = busiest[1] / max;
    expect(f.connections.get(busiest[0])).toMatchObject({
      value: busiest[1],
      width: 0.4 + 1.2 * k,
      colour: sampleRamp("sequential", k),
    });
    expect(colourField("utilization", input(doc, frame)).connections.size).toBe(0);
  });

  // Regression: with no floor paths, Flow showed a 0–12/h legend while nothing on the floor changed.
  it("flow colours the queues on the floor by throughput when there are no paths", () => {
    const noPaths = { ...doc, connections: doc.connections.map(({ path: _, ...c }) => c) };
    const frame = frameFor(noPaths, { [queue]: { entered: 12 } });
    const f = colourField("flow", input(noPaths, frame));
    expect(f.paths.size).toBe(0);
    expect(f.objects.get(queue)?.value).toBe(12);
    expect(f.missing).toBeNull();
  });

  it("flow says so when nothing on the floor carries flow", () => {
    const bare = {
      ...doc,
      order: doc.order.filter((id) => doc.blocks[id]?.kind !== "queue"),
      connections: doc.connections.map(({ path: _, ...c }) => c),
    };
    const f = colourField("flow", input(bare, frameFor(bare, {})));
    expect(f.missing).toBe("flow");
  });

  it("never touches its inputs, so colouring cannot change results", () => {
    const frame = deepFreeze(frameFor(doc, { [queue]: { contents: 3 } }));
    const frozen = deepFreeze(sampleDocument());
    for (const m of COLOUR_MODES) expect(() => colourField(m, input(frozen, frame))).not.toThrow();
  });
});

describe("colour by: state legend", () => {
  // Regression: the legend listed states in the order blocks first reported them, so it
  // reshuffled as a run went on. It lists the states present, always in the design order.
  it("lists the states present in BLOCK_STATES order, whatever order blocks report them", () => {
    const doc = sampleDocument();
    const [a, b, c] = doc.order;
    if (!a || !b || !c) throw new Error("sample has blocks");
    const keys = (states: Record<string, BlockState>) => {
      const blocks = Object.fromEntries(
        doc.order.map((id) => [id, { state: states[id] ?? "idle" }]),
      );
      const legend = colourField("state", input(doc, frameFor(doc, blocks))).legend;
      return legend?.kind === "categorical" ? legend.items.map((i) => i.key) : [];
    };
    const order = (ks: readonly BlockState[]) => BLOCK_STATES.filter((s) => ks.includes(s));
    const first = keys({ [a]: "starved", [b]: "busy", [c]: "blocked" });
    expect(first).toEqual(order(["idle", "busy", "blocked", "starved"]));
    expect(keys({ [a]: "busy", [b]: "blocked", [c]: "starved" })).toEqual(first);
  });
});
