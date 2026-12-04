import type { Dispatchable, SimContext } from "./context.ts";
import type { Entity } from "./entity.ts";
import type { Wait, WaitsFor } from "./waits-for.ts";

interface Offer {
  readonly from: Dispatchable;
  readonly entity: Entity;
  readonly since: number;
}

/**
 * The offers an object refused, in the order they get in: by the time the
 * offered entity was first refused since entering the object that holds it
 * (its block time), then by when the offer was made. One offer per upstream
 * object: a later offer from the same object replaces its earlier one.
 *
 * While anyone waits, only the first in line may enter, so a blocked entity
 * cannot be overtaken by a later one or by a newcomer offered in the same
 * instant. Freed capacity wakes the first in line only; each admission wakes
 * the next.
 */
export class WaitList {
  private offers: Offer[] = [];

  private readonly ctx: SimContext;
  /** The object whose line this is. */
  private readonly owner: WaitsFor;

  constructor(ctx: SimContext, owner: WaitsFor) {
    this.ctx = ctx;
    this.owner = owner;
  }

  /** Room in every object holding an offer of `e`; null when it was never refused. */
  static roomFor(e: Entity): readonly Wait[] | null {
    const lists = e.offeredAt;
    if (lists === null || lists.length === 0) return null;
    return lists.map((l) => ({ kind: "room", on: l.owner }));
  }

  /** Whether an offer from `from` would not jump the line. */
  isTurn(from: Dispatchable): boolean {
    const head = this.offers[0];
    return head === undefined || head.from === from;
  }

  /** When the first in line was first refused (its block time); null when nobody waits. */
  headSince(): number | null {
    return this.offers[0]?.since ?? null;
  }

  /** Records that `from`'s offer of `e` was refused now. */
  add(from: Dispatchable, e: Entity): void {
    e.blockedSince ??= this.ctx.now;
    const at = this.offers.findIndex((o) => o.from === from);
    if (at >= 0) {
      if (this.offers[at]?.entity === e) return;
      this.offers.splice(at, 1);
    }
    const since = e.blockedSince;
    const before = this.offers.findIndex((o) => o.since > since);
    const offer: Offer = { from, entity: e, since };
    if (before < 0) this.offers.push(offer);
    else this.offers.splice(before, 0, offer);
    if (at === 0 || before === 0) this.wake();
    e.offeredAt ??= [];
    if (!e.offeredAt.includes(this)) e.offeredAt.push(this);
  }

  /** Asks the first in line to offer again (capacity may have freed up). */
  wake(): void {
    const head = this.offers[0];
    if (head !== undefined) this.ctx.requestDispatch(head.from);
  }

  /** `e` entered an object or left the system: withdraw its offers everywhere and wake whoever is now first. */
  static admitted(e: Entity): void {
    const lists = e.offeredAt;
    e.offeredAt = null;
    e.blockedSince = null;
    if (lists === null) return;
    for (const list of lists) list.remove(e);
  }

  private remove(e: Entity): void {
    const at = this.offers.findIndex((o) => o.entity === e);
    if (at < 0) return;
    this.offers.splice(at, 1);
    if (at === 0) this.wake();
  }
}
