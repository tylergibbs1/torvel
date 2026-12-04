import { HISTORY_STATES, type ObjectLane, type RunHistory } from "@torvel/contracts";

/**
 * A synthetic run history of `blocks` processor lanes with `segments` exact segments each, for
 * the timeline's level-of-detail tests and its frame-time benchmark (the engine keeps at most
 * 4096 segments per lane). Deterministic: the same arguments give the same history.
 */
export function syntheticHistory(blocks: number, segments: number, horizonMs: number): RunHistory {
  let seed = 7;
  const rnd = () => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
    return seed / 2_147_483_648;
  };
  const step = Math.floor(horizonMs / segments);
  const objects: Record<string, ObjectLane> = {};
  for (let b = 0; b < blocks; b++) {
    const t: number[] = [];
    const state: number[] = [];
    const occupancy: number[] = [];
    for (let i = 0; i < segments; i++) {
      t.push(i * step);
      state.push(Math.floor(rnd() * HISTORY_STATES.length));
      occupancy.push(Math.floor(rnd() * 5));
    }
    objects[`proc_${b}`] = { kind: "processor", t, state, occupancy, merged: [] };
  }
  const sys = { t: [] as number[], wip: [] as number[], arrived: [] as number[] };
  const completed: number[] = [];
  const cycleTimeMs: number[] = [];
  for (let i = 0; i < segments; i++) {
    sys.t.push(i * step);
    sys.wip.push(Math.floor(rnd() * 20));
    sys.arrived.push(rnd() < 0.5 ? 1 : 0);
    const done = rnd() < 0.5 ? 1 : 0;
    completed.push(done);
    cycleTimeMs.push(done * 60_000);
  }
  const nowMs = step * segments;
  return {
    fromMs: 0,
    toMs: nowMs,
    nowMs,
    horizonMs,
    warmupMs: 0,
    resolutionMs: 0,
    states: [...HISTORY_STATES],
    objects: objects as RunHistory["objects"],
    system: { ...sys, completed, cycleTimeMs, merged: [] },
  };
}
