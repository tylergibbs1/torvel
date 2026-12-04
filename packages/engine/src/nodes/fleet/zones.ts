import { TorvelError } from "@torvel/contracts";

/** What zone control needs to know about a vehicle. */
export interface ZoneUser {
  /** 1-based, as messages name it. */
  readonly number: number;
  /** The zone it is stopped in front of, or null while it waits for none. */
  waitingFor: number | null;
}

/**
 * Zone control for one fleet: each zone holds at most one vehicle, and vehicles stopped in front
 * of a taken zone get it in the order they started waiting. A wait that would close a cycle
 * (each vehicle waiting for a zone the next one holds) is a deadlock: it throws instead of
 * letting the run hang. Only a new wait can close a cycle, so following the chain from the new
 * waiter finds every one.
 */
export class Zones<V extends ZoneUser> {
  private readonly holders: (V | null)[];
  private readonly queues: V[][];

  private readonly fleet: string;
  private readonly names: readonly string[];

  constructor(fleet: string, names: readonly string[]) {
    this.fleet = fleet;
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
    const cycle: string[] = [];
    let at: V = v;
    let want = zone;
    for (let steps = 0; steps <= this.holders.length; steps++) {
      const h = this.holder(want);
      if (h === null) break;
      cycle.push(
        `vehicle ${at.number} waits for zone ${this.name(want)}, held by vehicle ${h.number}`,
      );
      if (h === v) throw this.deadlock(cycle);
      if (h.waitingFor === null) break;
      at = h;
      want = h.waitingFor;
    }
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

  private name(zone: number): string {
    return this.names[zone] ?? String(zone);
  }

  private deadlock(cycle: readonly string[]): TorvelError {
    return new TorvelError(
      "deadlock",
      `Fleet "${this.fleet}" is deadlocked: ${cycle.join("; ")}. ` +
        "Make a segment one-way, add a passing place, or turn off zoneControl.",
    );
  }
}
