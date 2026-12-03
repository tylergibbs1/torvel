import { RAMPS, sampleRamp } from "@unbuilt/ui";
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
  DIFF_NEUTRAL,
} from "../src/workspace/colour-by/field.ts";
import { COLOUR_MODES, isColourChoice, resolveMode } from "../src/workspace/colour-by/modes.ts";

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

  it("scenario diff keeps differences inside the neutral band neutral", () => {
    const util = (busy: number) => ({
      block: proc,
      busy,
      blocked: 0,
      starved: 0,
      down: 0,
      offShift: 0,
    });
    const results = (busy: number) =>
      ({
        experiment: "e",
        kpis: [],
        replications: 3,
        seeds: [1, 2, 3],
        provenance: { revision: 1, modelHash: "h" },
        scenarios: [
          {
            scenario: "baseline",
            values: {},
            utilizationByBlock: [util(0.5)],
            wipSeries: [],
            cycleTimes: [],
          },
          {
            scenario: "s2",
            values: {},
            utilizationByBlock: [util(busy)],
            wipSeries: [],
            cycleTimes: [],
          },
        ],
      }) as unknown as ExperimentResults;
    const small = colourField("diff", input(doc, null, results(0.5 + DIFF_NEUTRAL / 2)));
    expect(small.objects.get(proc)?.colour).toBe(sampleRamp("diverging", 0.5));
    const big = colourField("diff", input(doc, null, results(0.8)));
    expect(big.objects.get(proc)?.colour).toBe(RAMPS.diverging.at(-1));
    expect(big.objects.get(proc)?.value).toBeCloseTo(0.3);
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

  it("never touches its inputs, so colouring cannot change results", () => {
    const frame = deepFreeze(frameFor(doc, { [queue]: { contents: 3 } }));
    const frozen = deepFreeze(sampleDocument());
    for (const m of COLOUR_MODES) expect(() => colourField(m, input(frozen, frame))).not.toThrow();
  });
});
