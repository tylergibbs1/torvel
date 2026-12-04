/** What zone control needs to know about a vehicle. */
export interface ZoneUser {
  /** 1-based, as messages name it. */
  readonly number: number;
  /** The zone it is stopped in front of, or null while it waits for none. */
  waitingFor: number | null;
}

/**
 * Zone control for one fleet: each zone holds at most one vehicle, and vehicles stopped in front
 * of a taken zone get it in the order they started waiting. Vehicles waiting for each other's
 * zones round a loop are a deadlock, which the run's wait-for graph finds (`waits-for.ts`).
 */
export class Zones<V extends ZoneUser> {
  private readonly holders: (V | null)[];
  private readonly queues: V[][];

  private readonly names: readonly string[];

  constructor(names: readonly string[]) {
    this.names = names;
    this.holders = names.map(() => null);
    this.queues = names.map(() => []);
  }

  holder(zone: number): V | null {
    return this.holders[zone] ?? null;
  }

  /** Takes `zone` for `v` if it is free (or already `v`'s); whether `v` holds it now. */
  take(zone: number, v: V): boolean {
    const h = this.holder(zone);
    if (h === v) return true;
    if (h !== null) return false;
    this.holders[zone] = v;
    return true;
  }

  /** `v` stops in front of `zone`, which another vehicle holds. */
  wait(zone: number, v: V): void {
    v.waitingFor = zone;
    this.queues[zone]?.push(v);
  }

  /** Frees `zone`; the first vehicle waiting for it gets it and is returned. */
  release(zone: number): V | null {
    const next = this.queues[zone]?.shift() ?? null;
    this.holders[zone] = next;
    if (next !== null) next.waitingFor = null;
    return next;
  }

  name(zone: number): string {
    return this.names[zone] ?? String(zone);
  }
}
