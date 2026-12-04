import type { ComparisonFamily } from "@torvel/contracts";
import { judgeDifferences, pairedDifference } from "@torvel/experiments/holm";
import { BLOCK_STATES, type RampKind, sampleRamp } from "@torvel/ui";
import type {
  BlockKind,
  BlockLive,
  BlockState,
  ExperimentResults,
  ModelDocument,
  RunFrame,
} from "../../data/types.ts";
import type { ColourMode } from "./modes.ts";

/**
 * The renderer-independent half of "Colour by": from the model, the latest run frame and the
 * latest experiment results, the value each object or path carries in a mode, its colour, and
 * the legend that explains it. Pure; the 3D scene, the plan and the flowchart only paint it.
 */

export interface ColourInput {
  readonly doc: ModelDocument;
  readonly frame: RunFrame | null;
  readonly results: ExperimentResults | null;
  /** The scenario compared with the baseline in "diff"; the first non-baseline when absent. */
  readonly compare: string | null;
  /** State colours for the current theme. */
  readonly stateColour: (s: BlockState) => string;
}

/** A value with the unit it is shown in; `format` turns it into hover/callout text. */
export type Unit = "percent" | "entities" | "share" | "perHour" | "points" | "state";

export interface ObjectEncoding {
  /** The measured value: a fraction (percent/share/points), a count, or a rate per hour. */
  readonly value: number;
  readonly colour: string;
  /** Extra height for stacked occupancy (WIP), in units of entities; 0 otherwise. */
  readonly stack: number;
  /** For "state": the state the colour stands for. */
  readonly state?: BlockState;
}

export interface PathEncoding {
  readonly value: number;
  readonly colour: string;
  /** Line width multiplier, 0.4 (no flow) … 1.6 (busiest path). */
  readonly width: number;
}

export type Legend =
  | {
      readonly kind: RampKind;
      readonly mode: ColourMode;
      readonly unit: Unit;
      readonly min: number;
      readonly max: number;
      /**
       * Values are drawn neutral unless Holm rejects them within this family of comparisons.
       * Null when no comparison had an interval; absent for fields that judge nothing.
       */
      readonly significance?: ComparisonFamily | null;
    }
  | {
      readonly kind: "categorical";
      readonly mode: ColourMode;
      readonly items: readonly { readonly key: BlockState; readonly colour: string }[];
    };

export interface ColourField {
  readonly mode: ColourMode;
  readonly unit: Unit;
  readonly objects: ReadonlyMap<string, ObjectEncoding>;
  readonly paths: ReadonlyMap<string, PathEncoding>;
  /** Flowchart connectors by connection id (flow only). */
  readonly connections: ReadonlyMap<string, PathEncoding>;
  /** Null when nothing is encoded (clay, or no data yet). */
  readonly legend: Legend | null;
  /**
   * Why there is nothing to show: the mode needs a run or results that are not there, or (flow)
   * the model has nothing on the floor that carries flow.
   */
  readonly missing: "run" | "results" | "flow" | null;
}

const SERVING: ReadonlySet<BlockKind> = new Set([
  "processor",
  "delay",
  "resourcePool",
  "batch",
  "split",
  "transportLink",
]);
const BUFFERS: ReadonlySet<BlockKind> = new Set(["queue", "storage"]);
/** Blocks that hold parts in transit: the floor's flow shows on them when there are no paths. */
const CARRIERS: ReadonlySet<BlockKind> = new Set([...BUFFERS, "transportLink"]);

const EMPTY: ColourField = {
  mode: "none",
  unit: "percent",
  objects: new Map(),
  paths: new Map(),
  connections: new Map(),
  legend: null,
  missing: null,
};

function blank(mode: ColourMode, unit: Unit, missing: ColourField["missing"]): ColourField {
  return { ...EMPTY, mode, unit, missing };
}

/** Mean of paired differences `after − before` (one replication: no interval, still a value). */
function meanOf(after: readonly number[], before: readonly number[]): number {
  const d = after.map((v, i) => v - (before[i] ?? v));
  return d.length ? d.reduce((s, x) => s + x, 0) / d.length : 0;
}

/** Where `v` sits in [min, max] as 0…1 (0.5 for an empty range). */
export function normalise(v: number, min: number, max: number): number {
  if (!(max > min)) return 0.5;
  return Math.min(1, Math.max(0, (v - min) / (max - min)));
}

/** Diverging colour for a signed value; zero is the ramp's neutral middle. */
export function divergingColour(v: number, span: number): string {
  if (v === 0 || span <= 0) return sampleRamp("diverging", 0.5);
  return sampleRamp("diverging", 0.5 + Math.max(-0.5, Math.min(0.5, v / span / 2)));
}

/**
 * Entities per hour along each connection, from the run so far. A connection carries what
 * leaves its source when that source has one outgoing connection, otherwise what enters its
 * target when that target has one incoming connection; a connection between a split and a
 * merge cannot be told apart from the frame and is left out.
 */
export function connectionFlows(doc: ModelDocument, frame: RunFrame): Map<string, number> {
  const out = new Map<string, number>();
  const hours = frame.time / 3600;
  if (!(hours > 0)) return out;
  const outgoing = new Map<string, number>();
  const incoming = new Map<string, number>();
  for (const c of doc.connections) {
    outgoing.set(c.from, (outgoing.get(c.from) ?? 0) + 1);
    incoming.set(c.to, (incoming.get(c.to) ?? 0) + 1);
  }
  const left = (b: BlockLive) => Math.max(0, b.entered - b.contents);
  for (const c of doc.connections) {
    const from = frame.blocks[c.from];
    const to = frame.blocks[c.to];
    if (from && outgoing.get(c.from) === 1) out.set(c.id, left(from) / hours);
    else if (to && incoming.get(c.to) === 1) out.set(c.id, to.entered / hours);
  }
  return out;
}

function byBlocks(
  doc: ModelDocument,
  frame: RunFrame,
  kinds: ReadonlySet<BlockKind>,
  pick: (b: BlockLive) => number,
): Map<string, number> {
  const out = new Map<string, number>();
  for (const id of doc.order) {
    const kind = doc.blocks[id]?.kind;
    const live = frame.blocks[id];
    if (kind && live && kinds.has(kind)) out.set(id, pick(live));
  }
  return out;
}

function sequential(
  mode: ColourMode,
  unit: Unit,
  values: Map<string, number>,
  min: number,
  max: number,
  stack?: (id: string, v: number) => number,
): ColourField {
  const objects = new Map<string, ObjectEncoding>();
  for (const [id, v] of values)
    objects.set(id, {
      value: v,
      colour: sampleRamp("sequential", normalise(v, min, max)),
      stack: stack?.(id, v) ?? 0,
    });
  return {
    mode,
    unit,
    objects,
    paths: new Map(),
    connections: new Map(),
    legend: { kind: "sequential", mode, unit, min, max },
    missing: null,
  };
}

/** The colour field for one mode. */
export function colourField(mode: ColourMode, input: ColourInput): ColourField {
  const { doc, frame } = input;
  switch (mode) {
    case "none":
      return EMPTY;
    case "state": {
      if (!frame) return blank(mode, "state", "run");
      const objects = new Map<string, ObjectEncoding>();
      const seen = new Set<BlockState>();
      for (const id of doc.order) {
        const live = frame.blocks[id];
        if (!live) continue;
        seen.add(live.state);
        objects.set(id, {
          value: 0,
          colour: input.stateColour(live.state),
          stack: 0,
          state: live.state,
        });
      }
      return {
        mode,
        unit: "state",
        objects,
        paths: new Map(),
        connections: new Map(),
        legend: {
          kind: "categorical",
          mode,
          // The states present, in the design order, so the legend never reshuffles.
          items: BLOCK_STATES.filter((s) => seen.has(s)).map((s) => ({
            key: s,
            colour: input.stateColour(s),
          })),
        },
        missing: null,
      };
    }
    case "utilization":
      if (!frame) return blank(mode, "percent", "run");
      return sequential(
        mode,
        "percent",
        byBlocks(doc, frame, SERVING, (b) => b.stateTime.busy),
        0,
        1,
      );
    case "wip": {
      if (!frame) return blank(mode, "entities", "run");
      const values = byBlocks(doc, frame, BUFFERS, (b) => b.contents);
      const max = Math.max(1, ...values.values());
      return sequential(mode, "entities", values, 0, max, (_id, v) => v);
    }
    case "constraint": {
      if (!frame) return blank(mode, "share", "run");
      const values = byBlocks(
        doc,
        frame,
        SERVING,
        (b) => b.stateTime.blocked - b.stateTime.starved,
      );
      const objects = new Map<string, ObjectEncoding>();
      for (const [id, v] of values)
        objects.set(id, { value: v, colour: divergingColour(v, 1), stack: 0 });
      return {
        mode,
        unit: "share",
        objects,
        paths: new Map(),
        connections: new Map(),
        legend: { kind: "diverging", mode, unit: "share", min: -1, max: 1 },
        missing: null,
      };
    }
    case "flow": {
      if (!frame) return blank(mode, "perHour", "run");
      const flows = connectionFlows(doc, frame);
      const byPath = new Map<string, number>();
      for (const c of doc.connections) {
        const f = flows.get(c.id);
        if (c.path && f !== undefined) byPath.set(c.path, (byPath.get(c.path) ?? 0) + f);
      }
      const hours = frame.time / 3600;
      const carried =
        hours > 0 ? byBlocks(doc, frame, CARRIERS, (b) => b.entered / hours) : new Map();
      // One scale for floor paths, carriers and flowchart connectors, so every canvas reads the
      // one legend.
      const max = Math.max(0, ...byPath.values(), ...flows.values(), ...carried.values());
      const encode = (values: Map<string, number>) => {
        const out = new Map<string, PathEncoding>();
        for (const [id, v] of values) {
          const k = normalise(v, 0, max);
          out.set(id, { value: v, colour: sampleRamp("sequential", k), width: 0.4 + 1.2 * k });
        }
        return out;
      };
      const objects = new Map<string, ObjectEncoding>();
      for (const [id, v] of carried)
        objects.set(id, {
          value: v,
          colour: sampleRamp("sequential", normalise(v, 0, max)),
          stack: 0,
        });
      const onFloor = byPath.size > 0 || objects.size > 0;
      return {
        mode,
        unit: "perHour",
        objects,
        paths: encode(byPath),
        connections: encode(flows),
        legend: { kind: "sequential", mode, unit: "perHour", min: 0, max },
        missing: onFloor ? null : "flow",
      };
    }
    case "diff": {
      const r = input.results;
      const base = r?.scenarios[0];
      const other =
        r?.scenarios.find((s) => s.scenario === input.compare && s !== base) ?? r?.scenarios[1];
      if (!base || !other) return blank(mode, "points", "results");
      // Every station's busy-share difference is one comparison; together they form one Holm
      // family, so a floor of many stations does not light up by chance.
      const judged = judgeDifferences(
        Object.entries(other.busyByBlock).flatMap(([id, reps]) => {
          const before = base.busyByBlock[id];
          return before && before.length === reps.length && doc.blocks[id]
            ? [{ arm: id, difference: pairedDifference("baseline", reps, before).estimate }]
            : [];
        }),
      );
      const means = new Map(
        [...judged].map(([id, test]) => [
          id,
          test?.mean ?? meanOf(other.busyByBlock[id] ?? [], base.busyByBlock[id] ?? []),
        ]),
      );
      const span = Math.max(0.05, ...[...means.values()].map((m) => Math.abs(m)));
      const objects = new Map<string, ObjectEncoding>();
      for (const [id, test] of judged) {
        const value = means.get(id) ?? 0;
        objects.set(id, {
          value,
          // Only a difference Holm rejects within the family of stations gets colour.
          colour: test?.significant ? divergingColour(value, span) : divergingColour(0, span),
          stack: 0,
        });
      }
      const family = [...judged.values()].find((x) => x !== null)?.family ?? null;
      return {
        mode,
        unit: "points",
        objects,
        paths: new Map(),
        connections: new Map(),
        legend: {
          kind: "diverging",
          mode,
          unit: "points",
          min: -span,
          max: span,
          significance: family,
        },
        missing: null,
      };
    }
  }
}
