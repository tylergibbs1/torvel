import {
  HISTORY_STATES,
  type ObjectKind,
  type ObjectLane,
  type ObjectState,
  type RunHistory,
} from "@torvel/contracts";
import type { BlockState, ModelDocument, RunFrame } from "../types.ts";

/** The engine has no setup state; the offline sample's setup counts as busy. */
const OBJECT_STATE: Readonly<Record<BlockState, ObjectState>> = {
  busy: "busy",
  idle: "idle",
  blocked: "blocked",
  starved: "starved",
  down: "down",
  setup: "busy",
  offShift: "offShift",
};

const code = (s: BlockState) => HISTORY_STATES.indexOf(OBJECT_STATE[s]);

/**
 * Builds history chunks from run frames, for a source that has no engine to
 * record it (the offline sample). Exact at frame resolution: a change between
 * two frames is dated at the later one. Frames at or before the last recorded
 * time add nothing, so replaying a deterministic run after a seek back leaves
 * the recorded history as it was.
 */
export class FrameHistoryRecorder {
  private readonly kinds: ReadonlyMap<string, ObjectKind>;
  private readonly last = new Map<string, { state: number; occupancy: number }>();
  private lastMs = -1;
  private lastWip = -1;
  private arrived = 0;
  private completed = 0;
  private cycleMs = 0;

  constructor(doc: ModelDocument) {
    this.kinds = new Map(
      doc.order.flatMap((id) => {
        const kind = doc.blocks[id]?.kind;
        return kind === undefined ? [] : [[id, kind]];
      }),
    );
  }

  /** What `frame` adds to the history, or null when it adds nothing. */
  record(frame: RunFrame): RunHistory | null {
    const ms = Math.round(frame.time * 1000);
    if (ms <= this.lastMs) return null;
    const first = this.lastMs < 0;
    this.lastMs = ms;
    const objects: Record<string, ObjectLane> = {};
    for (const [id, b] of Object.entries(frame.blocks)) {
      const kind = this.kinds.get(id);
      if (kind === undefined) continue;
      const state = code(b.state);
      const occupancy = b.contents;
      const prev = this.last.get(id);
      if (prev?.state === state && prev.occupancy === occupancy) continue;
      this.last.set(id, { state, occupancy });
      objects[id] = {
        kind,
        t: [first ? 0 : ms],
        state: [state],
        occupancy: [occupancy],
        merged: [],
      };
    }
    const k = frame.kpis;
    const cycleMs = (k.meanCycleTimeMin ?? 0) * 60_000 * k.completed;
    const arrived = k.arrived - this.arrived;
    const completed = k.completed - this.completed;
    const changed = k.wip !== this.lastWip || arrived !== 0 || completed !== 0;
    const system = changed
      ? {
          t: [first ? 0 : ms],
          wip: [k.wip],
          arrived: [Math.max(0, arrived)],
          completed: [Math.max(0, completed)],
          cycleTimeMs: [Math.max(0, cycleMs - this.cycleMs)],
          merged: [],
        }
      : { t: [], wip: [], arrived: [], completed: [], cycleTimeMs: [], merged: [] };
    this.lastWip = k.wip;
    this.arrived = k.arrived;
    this.completed = k.completed;
    this.cycleMs = cycleMs;
    return {
      fromMs: first ? 0 : ms,
      toMs: ms,
      nowMs: ms,
      horizonMs: Math.max(1, Math.round(frame.horizon * 1000)),
      warmupMs: Math.round(frame.warmup * 1000),
      resolutionMs: 0,
      states: [...HISTORY_STATES],
      objects: objects as RunHistory["objects"],
      system,
    };
  }
}
