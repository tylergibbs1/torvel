import type { MotionLog, RunHistory, SimSnapshot } from "@torvel/contracts";
import type { HistoryRequest, MotionRequest, MotionSimulation } from "@torvel/engine";

/**
 * One interactive replication with a playhead that moves both ways.
 *
 * Going back re-runs the replication from time 0 with the same compiled model
 * and seed, which is exact because runs are deterministic (cost: O(target)
 * events, no checkpoints). The furthest run is kept while the playhead is
 * behind it, so the history already recorded stays readable after a seek and
 * is replaced only once the playhead passes it again.
 */
export class Playback {
  private current: MotionSimulation;
  private furthest: MotionSimulation;
  private seeks = 0;
  private readonly restart: () => MotionSimulation;

  constructor(restart: () => MotionSimulation) {
    this.restart = restart;
    this.current = restart();
    this.furthest = this.current;
  }

  get now(): number {
    return this.current.now;
  }

  get horizon(): number {
    return this.current.horizon;
  }

  /** Counts backward seeks: a snapshot with a higher epoch may be earlier in time. */
  get epoch(): number {
    return this.seeks;
  }

  snapshot(): SimSnapshot {
    return this.current.snapshot();
  }

  /** Processes up to `count` events. */
  step(count: number): void {
    for (let i = 0; i < count && this.current.step(); i++);
    this.track();
  }

  /** Moves the playhead to `timeMs` (capped at the horizon), forward or back. */
  seek(timeMs: number): void {
    const target = Math.min(timeMs, this.current.horizon);
    if (target < this.current.now) {
      this.current = this.restart();
      this.seeks++;
    }
    this.current.advanceTo(target);
    this.track();
  }

  /** History over `[0, furthest time reached)`, which may run past the playhead. */
  history(request: HistoryRequest): RunHistory {
    return this.furthest.history(request);
  }

  /** Entity stays over `[0, furthest time reached]`, like `history`. */
  motion(request: MotionRequest): MotionLog {
    return this.furthest.motion(request);
  }

  private track(): void {
    if (this.current.now >= this.furthest.now) this.furthest = this.current;
  }
}
