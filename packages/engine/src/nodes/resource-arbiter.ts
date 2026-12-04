import type { ObjectId } from "@torvel/contracts";
import { type EventOwner, NOT_RECORDED, Phase, type SimContext } from "../context.ts";
import type { Entity } from "../entity.ts";
import type { Wait, WaitsFor } from "../waits-for.ts";
import type { Holding } from "./holdings.ts";
import type { PoolRuntime } from "./pool.ts";

export interface Need {
  readonly pool: PoolRuntime;
  readonly quantity: number;
}

/**
 * The holders of units `set` lacks now, any one of whom may free them; null when no pool of
 * it is short (only the order of requests holds it back) or the short one can free units by
 * itself. The first short pool stands for all: the set needs every one.
 */
export function shortOf(set: readonly Need[]): readonly Wait[] | null {
  const short = set.find((n) => n.pool.free() < n.quantity);
  return short === undefined ? null : short.pool.holders();
}

declare const leaseBrand: unique symbol;
/**
 * Units held for one entity. Only `ResourceClaim.acquire` makes one; give it back with `release`.
 * `travel`: ticks until the last moving unit reaches the station (0 when none moves).
 */
export type Lease = {
  readonly [leaseBrand]: true;
  readonly needs: readonly Need[];
  readonly travel: number;
};

/** A station that asks for units on behalf of the entity waiting in front of it. */
export interface Claimant extends EventOwner, WaitsFor {
  readonly id: ObjectId;
  /** Units are reserved for this claimant until the end of the current instant. */
  granted(): void;
  /** The claim started or stopped waiting (`ResourceClaim.waiting`), whoever caused it. */
  waitingChanged(): void;
}

/**
 * A queued request for units: one of `sets`, the first that can be granted in
 * full (alternatives in order of preference; a single set means all of it).
 */
export interface Waiter {
  readonly rank: number;
  readonly since: number;
  readonly sets: readonly (readonly Need[])[];
  /** The entity it asks for, whose own units it never preempts; null for a station. */
  readonly entity: Entity | null;
  /** Whether it may take units from preemptible holders of strictly lower rank. */
  readonly preempts: boolean;
  /** Where it waits: its entity's object, or the station; null for an entity outside. */
  readonly at: WaitsFor | null;
  /** The units of `sets[index]` are free now: take or reserve them. */
  serve(index: number): void;
}

/** What the arbiter does with a holding it preempts (the ledger applies the holder's policy). */
export interface PreemptionHandler {
  preempt(victim: Holding): void;
}

/**
 * Hands out pool units in request order. A request is keyed by its rank
 * (higher first; stations without a resource priority rank 0), then by when
 * its entity started waiting, then by registration order, and is granted when
 * every pool one of its sets needs has the units and no earlier request is
 * short of units in any of those pools (strict order: nobody overtakes a
 * request that is waiting for a pool, so a multi-unit request cannot be
 * starved by smaller ones).
 *
 * A station's grant reserves the units; its upstream re-offers the entity in
 * the dispatch phase, and a reservation not taken by the end of the instant
 * goes back to the pool. A Seize's grant takes the units at once.
 *
 * Preemption runs in its own dispatch-phase event, never inside another
 * object's step, so taking units from an entity (stopping or removing it)
 * cannot disturb an object that is moving entities at that moment.
 */
export class ResourceArbiter implements EventOwner {
  readonly id = "resources";
  historySlot = NOT_RECORDED;
  private queue: Waiter[] = [];
  private readonly order = new Map<Waiter, number>();
  private seq = 0;
  private granting = false;
  private again = false;
  private mayPreempt = false;
  private preemptionPending = false;
  private handler: PreemptionHandler | null = null;

  private readonly ctx: SimContext;

  constructor(ctx: SimContext) {
    this.ctx = ctx;
  }

  /** Wires who applies preemption policies; set once, before the run starts. */
  handlePreemption(handler: PreemptionHandler): void {
    this.handler = handler;
  }

  /** The handle a station uses for its fixed set of needs. */
  claim(claimant: Claimant, needs: readonly Need[]): ResourceClaim {
    return new ResourceClaim(this, claimant, needs);
  }

  /** Grant every request that can be served, in order. Call whenever units become free. */
  grant(): void {
    if (this.granting) {
      this.again = true;
      return;
    }
    this.granting = true;
    try {
      do {
        this.again = false;
        this.pass();
      } while (this.again);
    } finally {
      this.granting = false;
    }
  }

  private pass(): void {
    const blocked = new Set<PoolRuntime>();
    const open = (set: readonly Need[]) => set.every((n) => !blocked.has(n.pool));
    for (const w of [...this.queue]) {
      if (!this.order.has(w)) continue;
      const index = w.sets.findIndex((s) => open(s) && s.every((n) => n.pool.free() >= n.quantity));
      if (index >= 0) {
        this.dequeue(w);
        w.serve(index);
        continue;
      }
      if (w.preempts && this.handler !== null) {
        const p = w.sets.findIndex((s) => open(s) && victimsFor(s, w) !== null);
        if (p >= 0 && this.mayPreempt) {
          this.preempt(w, p);
          continue;
        }
        if (p >= 0) this.schedulePreemption();
      }
      for (const set of w.sets)
        for (const n of set) if (n.pool.free() < n.quantity) blocked.add(n.pool);
    }
  }

  private preempt(w: Waiter, index: number): void {
    const set = w.sets[index] ?? [];
    for (const victim of victimsFor(set, w) ?? []) this.handler?.preempt(victim);
    this.dequeue(w);
    w.serve(index);
    this.again = true;
  }

  private schedulePreemption(): void {
    if (this.preemptionPending) return;
    this.preemptionPending = true;
    this.ctx.schedule(0, Phase.Dispatch, this, () => {
      this.preemptionPending = false;
      this.mayPreempt = true;
      try {
        this.grant();
      } finally {
        this.mayPreempt = false;
      }
    });
  }

  /** Whether a request made now, behind every queued one, would be granted. */
  admits(needs: readonly Need[]): boolean {
    for (const n of needs) {
      if (n.pool.free() < n.quantity) return false;
      for (const w of this.queue) {
        if (w.sets.some((s) => s.some((m) => m.pool === n.pool && m.pool.free() < m.quantity)))
          return false;
      }
    }
    return true;
  }

  /** Queue `w` behind every request of higher or equal rank that started waiting no later. */
  enqueue(w: Waiter): void {
    this.order.set(w, this.seq++);
    const at = this.queue.findIndex(
      (q) => q.rank < w.rank || (q.rank === w.rank && q.since > w.since),
    );
    if (at < 0) this.queue.push(w);
    else this.queue.splice(at, 0, w);
  }

  /** Where the requests needing units of `pool` wait. */
  waitingFor(pool: PoolRuntime): WaitsFor[] {
    const out: WaitsFor[] = [];
    for (const w of this.queue) {
      if (w.at !== null && w.sets.some((s) => s.some((n) => n.pool === pool))) out.push(w.at);
    }
    return out;
  }

  /** Grants and preemptions can move any waiter. */
  waiters(): null {
    return null;
  }

  dequeue(w: Waiter): void {
    if (!this.order.delete(w)) return;
    this.queue.splice(this.queue.indexOf(w), 1);
  }

  reserve(c: ResourceClaim): void {
    for (const n of c.needs) n.pool.reserve(n.quantity);
    const reservation: Reservation = { kind: "reserved" };
    c.moveTo(reservation);
    // The claimant's upstream dispatch is scheduled first, so it runs before the expiry.
    c.claimant.granted();
    this.ctx.schedule(0, Phase.Dispatch, c.claimant, () => {
      if (c.current !== reservation) return;
      c.dropReservation();
      this.grant();
    });
  }
}

/**
 * Holdings to preempt so that every need of `set` can be met for `w`, or
 * null if that is impossible: in each short pool (on shift), units of
 * preemptible holders ranked strictly below `w`, the lowest rank first, then
 * the most recent seize.
 */
function victimsFor(set: readonly Need[], w: Waiter): Holding[] | null {
  const victims: Holding[] = [];
  for (const n of set) {
    let free = n.pool.free();
    if (free >= n.quantity) continue;
    if (!n.pool.onShiftNow) return null;
    const candidates = [...n.pool.preemptible]
      .filter((h) => h.rank < w.rank && h.owner !== w.entity)
      .sort((a, b) => a.rank - b.rank || b.since - a.since || b.seq - a.seq);
    for (const h of candidates) {
      if (free >= n.quantity) break;
      victims.push(h);
      free += h.quantity;
    }
    if (free < n.quantity) return null;
  }
  return victims;
}

type Reservation = { readonly kind: "reserved" };
type ClaimState =
  | { readonly kind: "none" }
  | { readonly kind: "queued"; readonly waiter: Waiter }
  | Reservation;

/** One station's standing request for its needs. */
export class ResourceClaim {
  /** Changed only through `moveTo`, so the claimant hears of every change to `waiting`. */
  private state: ClaimState = { kind: "none" };

  private readonly arbiter: ResourceArbiter;
  readonly claimant: Claimant;
  readonly needs: readonly Need[];

  constructor(arbiter: ResourceArbiter, claimant: Claimant, needs: readonly Need[]) {
    this.arbiter = arbiter;
    this.claimant = claimant;
    this.needs = needs;
  }

  get current(): ClaimState {
    return this.state;
  }

  /** The only way to change the claim's state (used by the claim and its arbiter). */
  moveTo(next: ClaimState): void {
    const was = this.waiting;
    this.state = next;
    if (this.waiting !== was) this.claimant.waitingChanged();
  }

  /** Queued for units, or holding a grant not yet taken. */
  get waiting(): boolean {
    return this.state.kind !== "none";
  }

  /** Whether `acquire` would succeed now: a grant is reserved, or a new request would be granted. */
  canAcquire(): boolean {
    switch (this.state.kind) {
      case "reserved":
        return true;
      case "queued":
        return false;
      case "none":
        return this.arbiter.admits(this.needs);
    }
  }

  /** Takes the units. Only call after `canAcquire()` returned true in the same step. */
  acquire(): Lease {
    const reserved = this.state.kind === "reserved";
    let travel = 0;
    for (const n of this.needs) {
      if (reserved) n.pool.unreserve(n.quantity);
      n.pool.acquire(n.quantity);
      n.pool.lend(this.claimant, n.quantity);
      travel = Math.max(travel, n.pool.dispatch(n.quantity, this.claimant.id));
    }
    this.moveTo({ kind: "none" });
    return { needs: this.needs, travel } as Lease;
  }

  /**
   * Queue for units on behalf of an entity of `rank` waiting since `since`.
   * Keeps an existing place unless a different entity (another rank or wait
   * start) now stands in front of the station.
   */
  request(rank: number, since: number): void {
    if (this.needs.length === 0) return;
    const s = this.state;
    if (s.kind === "reserved") return;
    if (s.kind === "none") {
      this.queue(rank, since);
      return;
    }
    if (s.waiter.rank === rank && s.waiter.since === since) return;
    // Another entity now waits in front: requeue at its place, which may unblock others.
    this.arbiter.dequeue(s.waiter);
    this.queue(rank, since);
    this.arbiter.grant();
  }

  private queue(rank: number, since: number): void {
    const waiter: Waiter = {
      rank,
      since,
      sets: [this.needs],
      entity: null,
      preempts: false,
      at: this.claimant,
      serve: () => this.arbiter.reserve(this),
    };
    this.arbiter.enqueue(waiter);
    this.moveTo({ kind: "queued", waiter });
  }

  /** Leave the queue or hand back a grant (the station stopped accepting). */
  withdraw(): void {
    switch (this.state.kind) {
      case "none":
        return;
      case "queued":
        this.arbiter.dequeue(this.state.waiter);
        this.moveTo({ kind: "none" });
        break;
      case "reserved":
        this.dropReservation();
        break;
    }
    this.arbiter.grant();
  }

  release(lease: Lease): void {
    if (lease.needs.length === 0) return;
    for (const n of lease.needs) {
      n.pool.takeBack(this.claimant, n.quantity);
      n.pool.releaseFrom(n.quantity, this.claimant.id);
    }
    this.arbiter.grant();
  }

  dropReservation(): void {
    for (const n of this.needs) n.pool.unreserve(n.quantity);
    this.moveTo({ kind: "none" });
  }
}
