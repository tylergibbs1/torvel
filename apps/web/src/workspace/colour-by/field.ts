import { type RampKind, sampleRamp } from "@unbuilt/ui";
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
      /** Values within ±neutral of zero are drawn neutral (diverging only). */
      readonly neutral?: number;
    }
  | {
      readonly kind: "categorical";
      readonly mode: ColourMode;
      readonly items: readonly { readonly key: string; readonly colour: string }[];
    };

export interface ColourField {
  readonly mode: ColourMode;
  readonly unit: Unit;
  readonly objects: ReadonlyMap<string, ObjectEncoding>;
  readonly paths: ReadonlyMap<string, PathEncoding>;
  /** Null when nothing is encoded (clay, or no data yet). */
  readonly legend: Legend | null;
  /** Why there is nothing to show, when the mode needs data that is not there. */
  readonly missing: "run" | "results" | null;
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
/** Per-block utilization differences inside this band are shown neutral. */
export const DIFF_NEUTRAL = 0.02;

const EMPTY: ColourField = {
  mode: "none",
  unit: "percent",
  objects: new Map(),
  paths: new Map(),
  legend: null,
  missing: null,
};

function blank(mode: ColourMode, unit: Unit, missing: ColourField["missing"]): ColourField {
  return { ...EMPTY, mode, unit, missing };
}

/** Where `v` sits in [min, max] as 0…1 (0.5 for an empty range). */
export function normalise(v: number, min: number, max: number): number {
  if (!(max > min)) return 0.5;
  return Math.min(1, Math.max(0, (v - min) / (max - min)));
}

/** Diverging colour for a signed value; inside the neutral band it is the ramp's middle. */
export function divergingColour(v: number, span: number, neutral = 0): string {
  if (Math.abs(v) <= neutral || span <= 0) return sampleRamp("diverging", 0.5);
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
        legend: {
          kind: "categorical",
          mode,
          items: [...seen].map((s) => ({ key: s, colour: input.stateColour(s) })),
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
      const max = Math.max(0, ...byPath.values());
      const paths = new Map<string, PathEncoding>();
      for (const [id, v] of byPath) {
        const k = normalise(v, 0, max);
        paths.set(id, { value: v, colour: sampleRamp("sequential", k), width: 0.4 + 1.2 * k });
      }
      return {
        mode,
        unit: "perHour",
        objects: new Map(),
        paths,
        legend: { kind: "sequential", mode, unit: "perHour", min: 0, max },
        missing: null,
      };
    }
    case "diff": {
      const r = input.results;
      const base = r?.scenarios[0];
      const other =
        r?.scenarios.find((s) => s.scenario === input.compare && s !== base) ?? r?.scenarios[1];
      if (!base || !other) return blank(mode, "points", "results");
      const before = new Map(base.utilizationByBlock.map((u) => [u.block, u.busy]));
      const deltas = new Map<string, number>();
      for (const u of other.utilizationByBlock) {
        const b = before.get(u.block);
        if (b !== undefined && doc.blocks[u.block]) deltas.set(u.block, u.busy - b);
      }
      const span = Math.max(0.05, ...[...deltas.values()].map(Math.abs));
      const objects = new Map<string, ObjectEncoding>();
      for (const [id, v] of deltas)
        objects.set(id, { value: v, colour: divergingColour(v, span, DIFF_NEUTRAL), stack: 0 });
      return {
        mode,
        unit: "points",
        objects,
        paths: new Map(),
        legend: {
          kind: "diverging",
          mode,
          unit: "points",
          min: -span,
          max: span,
          neutral: DIFF_NEUTRAL,
        },
        missing: null,
      };
    }
  }
}
