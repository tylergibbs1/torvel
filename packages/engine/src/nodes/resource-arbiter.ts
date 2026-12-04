import type { ObjectId } from "@torvel/contracts";
import { type EventOwner, Phase, type SimContext } from "../context.ts";
import type { PoolRuntime } from "./pool.ts";

export interface Need {
  readonly pool: PoolRuntime;
  readonly quantity: number;
}

declare const leaseBrand: unique symbol;
/** Units held for one entity. Only `ResourceClaim.acquire` makes one; give it back with `release`. */
export type Lease = { readonly [leaseBrand]: true; readonly needs: readonly Need[] };

/** A station that asks for units on behalf of the entity waiting in front of it. */
export interface Claimant extends EventOwner {
  readonly id: ObjectId;
  /** Units are reserved for this claimant until the end of the current instant. */
  granted(): void;
  /** The claim started or stopped waiting (`ResourceClaim.waiting`), whoever caused it. */
  waitingChanged(): void;
}

type Reservation = { readonly kind: "reserved" };
type ClaimState =
  | { readonly kind: "none" }
  | { readonly kind: "queued"; readonly rank: number; readonly since: number; readonly seq: number }
  | Reservation;

/**
 * Hands out pool units in request order. A request is keyed by its rank
 * (higher first; stations without a resource priority rank 0), then by when
 * its entity started waiting, then by registration order, and is granted when
 * every pool it needs has the units and no earlier request is short of units
 * in any of those pools (strict order: nobody overtakes a request that is
 * waiting for a pool, so a multi-unit request cannot be starved by smaller
 * ones). A grant reserves the units; the claimant's upstream re-offers its
 * entity in the dispatch phase, and a reservation not taken by the end of the
 * instant goes back to the pool.
 */
export class ResourceArbiter {
  private queue: ResourceClaim[] = [];
  private seq = 0;

  private readonly ctx: SimContext;

  constructor(ctx: SimContext) {
    this.ctx = ctx;
  }

  /** The handle a station uses for its fixed set of needs. */
  claim(claimant: Claimant, needs: readonly Need[]): ResourceClaim {
    return new ResourceClaim(this, claimant, needs);
  }

  /** Grant every request that can be served, in order. Call whenever units become free. */
  grant(): void {
    const blocked = new Set<PoolRuntime>();
    for (const c of [...this.queue]) {
      const short = c.needs.filter((n) => n.pool.free() < n.quantity);
      if (short.length === 0 && c.needs.every((n) => !blocked.has(n.pool))) {
        this.queue.splice(this.queue.indexOf(c), 1);
        this.reserve(c);
      } else {
        for (const n of short) blocked.add(n.pool);
      }
    }
  }

  /** Whether a request made now, behind every queued one, would be granted. */
  admits(needs: readonly Need[]): boolean {
    for (const n of needs) {
      if (n.pool.free() < n.quantity) return false;
      for (const c of this.queue) {
        if (c.needs.some((m) => m.pool === n.pool && m.pool.free() < m.quantity)) return false;
      }
    }
    return true;
  }

  enqueue(c: ResourceClaim, rank: number, since: number): ClaimState {
    const state = { kind: "queued", rank, since, seq: this.seq++ } as const;
    const at = this.queue.findIndex((q) => {
      const s = q.queuedAt;
      return s !== null && (s.rank < rank || (s.rank === rank && s.since > since));
    });
    if (at < 0) this.queue.push(c);
    else this.queue.splice(at, 0, c);
    return state;
  }

  dequeue(c: ResourceClaim): void {
    const at = this.queue.indexOf(c);
    if (at >= 0) this.queue.splice(at, 1);
  }

  private reserve(c: ResourceClaim): void {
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

  get queuedAt(): { rank: number; since: number; seq: number } | null {
    return this.state.kind === "queued" ? this.state : null;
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
    for (const n of this.needs) {
      if (reserved) n.pool.unreserve(n.quantity);
      n.pool.acquire(n.quantity);
    }
    this.moveTo({ kind: "none" });
    return { needs: this.needs } as Lease;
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
      this.moveTo(this.arbiter.enqueue(this, rank, since));
      return;
    }
    if (s.rank === rank && s.since === since) return;
    // Another entity now waits in front: requeue at its place, which may unblock others.
    this.arbiter.dequeue(this);
    this.moveTo(this.arbiter.enqueue(this, rank, since));
    this.arbiter.grant();
  }

  /** Leave the queue or hand back a grant (the station stopped accepting). */
  withdraw(): void {
    switch (this.state.kind) {
      case "none":
        return;
      case "queued":
        this.arbiter.dequeue(this);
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
    for (const n of lease.needs) n.pool.release(n.quantity);
    this.arbiter.grant();
  }

  dropReservation(): void {
    for (const n of this.needs) n.pool.unreserve(n.quantity);
    this.moveTo({ kind: "none" });
  }
}
