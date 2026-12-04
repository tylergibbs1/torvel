import type { EngineMovement } from "../engine-model.ts";
import { TimeWeighted } from "../stats.ts";

/**
 * Where a moving pool's idle units stand, and how long they walk. Site 0 is
 * home; the others are the Services that take the pool. Units in use are not
 * counted here: they are at the site that took them, or walking home.
 */
export class Walks {
  private readonly idle: number[];
  private readonly siteOf: ReadonlyMap<string, number>;
  /** Units walking now, to work or home. */
  readonly walking = new TimeWeighted(0);
  private readonly spec: EngineMovement;

  constructor(spec: EngineMovement, capacity: number) {
    this.spec = spec;
    this.siteOf = new Map(spec.sites.map((id, i) => [id as string, i]));
    this.idle = spec.sites.map((_, i) => (i === 0 ? capacity : 0));
  }

  private site(at: string): number {
    const s = this.siteOf.get(at);
    if (s === undefined) throw new Error(`no walking distance to ${at}`);
    return s;
  }

  private ticks(from: number, to: number): number {
    return this.spec.ticks[from]?.[to] ?? 0;
  }

  /**
   * Sends `quantity` idle units to `at`, each the nearest one left (ties go to
   * the lower site). Returns where each unit walks from and for how long.
   */
  send(quantity: number, at: string): { from: string; ticks: number }[] {
    const to = this.site(at);
    const walks: { from: string; ticks: number }[] = [];
    for (let k = 0; k < quantity; k++) {
      let best = -1;
      for (let i = 0; i < this.idle.length; i++) {
        if ((this.idle[i] ?? 0) === 0) continue;
        if (best < 0 || this.ticks(i, to) < this.ticks(best, to)) best = i;
      }
      if (best < 0) throw new Error(`${this.spec.sites[0]}: no idle unit to send`);
      this.idle[best] = (this.idle[best] ?? 0) - 1;
      walks.push({ from: this.spec.sites[best] as string, ticks: this.ticks(best, to) });
    }
    return walks;
  }

  /** Units done at `at`: ticks to walk home, or 0 when they wait there (or are home). */
  leave(quantity: number, at: string): number {
    const from = this.site(at);
    const back = this.spec.returnHome ? this.ticks(from, 0) : 0;
    if (back === 0) this.idle[from] = (this.idle[from] ?? 0) + quantity;
    return back;
  }

  /** Units preempted at `at`: idle there at once, to be sent from there. */
  stand(quantity: number, at: string): void {
    const site = this.site(at);
    this.idle[site] = (this.idle[site] ?? 0) + quantity;
  }

  get home(): string {
    return this.spec.sites[0] as string;
  }

  /** New units (a hybrid run raised the pool's count) start idle at home. */
  hire(quantity: number): void {
    this.idle[0] = (this.idle[0] ?? 0) + quantity;
  }

  /**
   * Takes up to `quantity` idle units out of the pool, those at home first, then by site
   * order (the pool shrank). Returns how many it took.
   */
  retire(quantity: number): number {
    let left = quantity;
    for (let i = 0; i < this.idle.length && left > 0; i++) {
      const take = Math.min(left, this.idle[i] ?? 0);
      this.idle[i] = (this.idle[i] ?? 0) - take;
      left -= take;
    }
    return quantity - left;
  }

  /** Units that walked home are idle there. */
  arrivedHome(quantity: number): void {
    this.idle[0] = (this.idle[0] ?? 0) + quantity;
  }
}
