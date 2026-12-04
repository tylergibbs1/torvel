import { SampleAccumulator, TimeWeighted } from "./stats.ts";

/** Whole-system counters and statistics; counters cover the observation window. */
export class SystemStats {
  arrivals = 0;
  created = 0;
  consumed = 0;
  completions = 0;
  scrapped = 0;
  dropped = 0;
  inSystemAtStart = 0;
  readonly wip: TimeWeighted;
  readonly cycleTime: SampleAccumulator[];
  readonly queueWait = new SampleAccumulator();

  constructor(entityTypeCount: number) {
    this.wip = new TimeWeighted(0);
    this.cycleTime = Array.from({ length: entityTypeCount }, () => new SampleAccumulator());
  }

  get inSystem(): number {
    return this.wip.current;
  }

  reset(t: number): void {
    this.arrivals = 0;
    this.created = 0;
    this.consumed = 0;
    this.completions = 0;
    this.scrapped = 0;
    this.dropped = 0;
    this.inSystemAtStart = this.wip.current;
    this.wip.reset(t);
    for (const c of this.cycleTime) c.reset();
    this.queueWait.reset();
  }
}
