import { type MotionLog, MotionStore } from "@torvel/contracts";

/**
 * Where every entity of the live playback was, outside React: the run source merges each
 * motion window it reads (before it publishes the frame that window reaches), and the 3D view
 * reads positions from it at the playhead. Reading never feeds back into the run.
 */
interface MotionFeed {
  /** Stays merged so far; replaced, never cleared in place, when a run starts. */
  store: MotionStore;
  /** Engine object id → editor block that draws it (a processor draws its embedded queue). */
  blockOf: ReadonlyMap<string, string>;
  /** Where the next window starts: stays still open there are read again. */
  fromMs: number;
}

export const motionFeed: MotionFeed = { store: new MotionStore(), blockOf: new Map(), fromMs: 0 };

export function resetMotion(embedded: ReadonlyMap<string, string>): void {
  motionFeed.store = new MotionStore();
  motionFeed.blockOf = embedded;
  motionFeed.fromMs = 0;
}

/** Merges a window; the next starts where this one ended, reading stays still open there again. */
export function mergeMotion(log: MotionLog): void {
  motionFeed.store.merge(log);
  motionFeed.fromMs = log.toMs;
}
