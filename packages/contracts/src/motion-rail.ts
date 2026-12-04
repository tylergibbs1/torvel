import type { MotionRail, RailBlockState, RailPose } from "./motion.ts";

/** A train or standing cut at some time: where its front is now, metres along its path. */
export interface RailBodyAt {
  readonly key: string;
  readonly yard: string;
  readonly path: readonly string[];
  readonly vehicles: RailPose["vehicles"];
  readonly front: number;
  readonly moving: boolean;
}

/**
 * Where a pose's front is `t` ms: at rest before its first phase and after its last, moving by
 * each phase's constant acceleration in between (phase times are ms after `atMs`).
 */
export function railFrontAt(pose: RailPose, t: number): { front: number; moving: boolean } {
  const dt = t - pose.atMs;
  const phases = pose.phases;
  const first = phases[0];
  if (first === undefined || dt <= first.at) return { front: pose.front, moving: false };
  let p = first;
  for (const q of phases) if (q.at <= dt) p = q;
  let s = (dt - p.at) / 1000;
  const last = p === phases[phases.length - 1];
  // The last phase brakes to rest: it ends when its speed reaches 0.
  const stop = p.a < 0 ? p.v / -p.a : Number.POSITIVE_INFINITY;
  const moving = !(last && s >= stop);
  s = Math.min(s, stop);
  return { front: pose.front + p.x + p.v * s + (p.a * s * s) / 2, moving };
}

/** The latest item at or before `t` in a list sorted by `atMs`; undefined before the first. */
function latest<T extends { readonly atMs: number }>(list: readonly T[], t: number): T | undefined {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((list[mid] as T).atMs <= t) lo = mid + 1;
    else hi = mid;
  }
  return list[lo - 1];
}

/** Appends `item` to its key's list in time order; one at the same instant replaces the last. */
function add<T extends { readonly atMs: number }>(map: Map<string, T[]>, key: string, item: T) {
  const list = map.get(key);
  if (list === undefined) {
    map.set(key, [item]);
    return;
  }
  const last = list[list.length - 1] as T;
  if (item.atMs > last.atMs) list.push(item);
  else if (item.atMs === last.atMs) list[list.length - 1] = item;
  // Older: a window read again resends what is already here.
}

/** Train poses and block states merged from motion windows, by train and by block. */
export class RailStore {
  private readonly poses = new Map<string, RailPose[]>();
  private readonly blocks = new Map<string, RailBlockState[]>();

  merge(rail: MotionRail): void {
    for (const p of rail.poses) add(this.poses, p.key, p);
    for (const b of rail.blocks) add(this.blocks, `${b.yard}/${b.track}`, b);
  }

  get empty(): boolean {
    return this.poses.size === 0;
  }

  /** Every train and standing cut at `t`, with its front moved to where it is then. */
  at(t: number): RailBodyAt[] {
    const out: RailBodyAt[] = [];
    for (const list of this.poses.values()) {
      const p = latest(list, t);
      if (p === undefined || p.gone) continue;
      const { front, moving } = railFrontAt(p, t);
      out.push({
        key: p.key,
        yard: p.yard,
        path: p.path,
        vehicles: p.vehicles,
        front,
        moving,
      });
    }
    return out;
  }

  /** A block's state at `t`; free before anything was recorded for it. */
  blockAt(yard: string, track: string, t: number): RailBlockState["state"] {
    const list = this.blocks.get(`${yard}/${track}`);
    return (list && latest(list, t)?.state) ?? "free";
  }
}
