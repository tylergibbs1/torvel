import { type PreemptionPolicy, TorvelError } from "@torvel/contracts";
import type { SimContext } from "../context.ts";
import type { Entity } from "../entity.ts";
import type { Need, PreemptionHandler, ResourceArbiter, Waiter } from "./resource-arbiter.ts";

/** What the ledger needs to know about the Seize where units were taken. */
export interface SeizeOrigin {
  readonly id: string;
  /** The Seize's alternative sets, for `seizeAnyOther`. */
  readonly sets: readonly (readonly Need[])[];
  readonly preemption: PreemptionPolicy;
}

/** Units of one pool an entity took at a Seize. */
export interface Holding {
  /** The entity holding them; a batch or assembly takes over its members' holdings. */
  owner: Entity;
  readonly pool: Need["pool"];
  readonly quantity: number;
  /** The rank its request had: preemption takes from lower ranks only. */
  readonly rank: number;
  /** When the entity first asked for them; a re-request after preemption keeps it. */
  readonly since: number;
  readonly seq: number;
  readonly origin: SeizeOrigin;
}

/** An entity's queued request for units: at a Seize, or to get units back after preemption. */
export class EntityRequest implements Waiter {
  readonly preempts = true;
  readonly entity: Entity;
  readonly rank: number;
  readonly since: number;
  readonly sets: readonly (readonly Need[])[];
  private readonly onServe: (index: number) => void;

  constructor(
    entity: Entity,
    rank: number,
    since: number,
    sets: readonly (readonly Need[])[],
    onServe: (index: number) => void,
  ) {
    this.entity = entity;
    this.rank = rank;
    this.since = since;
    this.sets = sets;
    this.onServe = onServe;
  }

  serve(index: number): void {
    this.onServe(index);
  }
}

/** A request to get back units lost to preemption. */
export type Reseize = EntityRequest;

function hold(e: Entity, h: Holding): void {
  if (e.held === null) e.held = [h];
  else e.held.push(h);
}

/**
 * Who holds which units taken at Seize objects. Gives them back on Release or
 * when the entity leaves the system, hands them over when entities are
 * combined, and applies the holder's policy when they are preempted.
 */
export class HoldingLedger implements PreemptionHandler {
  private seq = 0;

  private readonly ctx: SimContext;
  private readonly arbiter: ResourceArbiter;

  constructor(ctx: SimContext, arbiter: ResourceArbiter) {
    this.ctx = ctx;
    this.arbiter = arbiter;
    arbiter.handlePreemption(this);
  }

  /** `e` takes `needs` now (the arbiter found them free) for `origin`. */
  take(e: Entity, needs: readonly Need[], rank: number, since: number, origin: SeizeOrigin): void {
    for (const n of needs) {
      n.pool.acquire(n.quantity);
      const h: Holding = {
        owner: e,
        pool: n.pool,
        quantity: n.quantity,
        rank,
        since,
        seq: this.seq++,
        origin,
      };
      hold(e, h);
      if (origin.preemption !== "none") n.pool.preemptible.add(h);
    }
  }

  /** Gives back the units `e` holds that `which` selects; true if there were any. */
  release(e: Entity, which: (h: Holding) => boolean = () => true): boolean {
    const any = this.giveBack(e, which);
    if (any) this.arbiter.grant();
    return any;
  }

  /**
   * Like `release`, but the freed units are handed out only at the next
   * `regrant`: a Release lets the entity enter the next object first, so it
   * competes for them in order like everyone else.
   */
  giveBack(e: Entity, which: (h: Holding) => boolean): boolean {
    const held = e.held;
    if (held === null) return false;
    const kept: Holding[] = [];
    for (const h of held) {
      if (which(h)) {
        h.pool.preemptible.delete(h);
        h.pool.releaseFrom(h.quantity, h.origin.id);
      } else kept.push(h);
    }
    if (kept.length === held.length) return false;
    e.held = kept.length > 0 ? kept : null;
    return true;
  }

  regrant(): void {
    this.arbiter.grant();
  }

  /**
   * Takes everything `from` hold off them, to hand to the entity that replaces
   * them (batching, assembling, splitting) with `attach`.
   */
  detach(from: readonly Entity[]): Holding[] {
    const out: Holding[] = [];
    for (const f of from) {
      if (f.held !== null) out.push(...f.held);
      f.held = null;
    }
    return out;
  }

  attach(holdings: readonly Holding[], to: Entity): void {
    for (const h of holdings) {
      h.owner = to;
      hold(to, h);
    }
  }

  /** `e` leaves the system: it gives back every unit and stops waiting for any. */
  discard(e: Entity): void {
    for (const r of e.reseizing ?? []) this.arbiter.dequeue(r);
    e.reseizing = null;
    this.release(e);
  }

  preempt(victim: Holding): void {
    const e = victim.owner;
    if (!e.held?.includes(victim)) return; // given back with an earlier victim of the same entity
    this.ctx.record("preempt", victim.pool.id, e);
    const location = e.location;
    if (location === null) throw new TorvelError("internal", `entity ${e.id} holds units outside`);
    switch (victim.origin.preemption) {
      case "none":
        throw new TorvelError("internal", `${victim.origin.id}: units are not preemptible`);
      case "wait":
        this.release(e, (h) => h === victim);
        this.reseize(e, [[{ pool: victim.pool, quantity: victim.quantity }]], victim);
        return;
      case "seizeAnyOther":
        this.release(e, (h) => h.origin === victim.origin);
        this.reseize(e, victim.origin.sets, victim);
        return;
      case "terminate":
        location.evict(e);
        return;
    }
  }

  private reseize(e: Entity, sets: readonly (readonly Need[])[], lost: Holding): void {
    const frozen = e.reseizing !== null;
    const request = new EntityRequest(e, lost.rank, lost.since, sets, (index) => {
      this.take(e, sets[index] ?? [], lost.rank, lost.since, lost.origin);
      const rest = (e.reseizing ?? []).filter((r) => r !== request);
      e.reseizing = rest.length > 0 ? rest : null;
      if (e.reseizing === null) e.location?.thaw(e);
    });
    if (e.reseizing === null) e.reseizing = [request];
    else e.reseizing.push(request);
    if (!frozen) e.location?.freeze(e);
    this.arbiter.enqueue(request);
  }
}
