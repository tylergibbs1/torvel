import { TorvelError } from "@torvel/contracts";
import { type EntityView, Phase, type SimContext, type SimEvent } from "../../context.ts";
import type { Entity } from "../../entity.ts";
import { type BeltItem, BeltNode, type EngineBelt } from "./belt.ts";

/** An item on the belt, linked to its neighbours and its train. */
interface Car {
  readonly item: BeltItem;
  ahead: Car | null;
  behind: Car | null;
  train: Train;
}

/**
 * Items closed up exactly one pitch apart, which move and stop as one. The head's position is
 * `travelled() - anchor` while moving and `anchor` while stopped.
 */
interface Train {
  head: Car;
  tail: Car;
  count: number;
  moving: boolean;
  anchor: number;
  /** Stopped at the end because its head's output refused it. */
  blocked: boolean;
  event: SimEvent | null;
  ahead: Train | null;
  behind: Train | null;
}

/**
 * A belt that keeps running while items queue on it. Only train heads have events: reaching
 * the end, a station, or the stopped train ahead (then the two trains become one). A release
 * restarts a whole train at once, so a queue of n items costs one event per item, not n.
 */
export class AccumulatingBelt extends BeltNode {
  private front: Train | null = null;
  private back: Train | null = null;
  /** Stations working that halt the whole belt. */
  private halts = 0;

  constructor(ctx: SimContext, belt: EngineBelt) {
    super(ctx, belt);
  }

  private headAt(t: Train): number {
    return t.moving ? this.travelled() - t.anchor : t.anchor;
  }

  private tailAt(t: Train): number {
    return this.headAt(t) - (t.count - 1) * this.belt.pitch;
  }

  private stop(t: Train): void {
    if (t.moving) t.anchor = this.travelled() - t.anchor;
    t.moving = false;
    this.cancel(t);
  }

  private restart(t: Train, headAt: number): void {
    t.moving = true;
    t.anchor = this.travelled() - headAt;
  }

  private cancel(t: Train): void {
    if (t.event !== null) t.event.cancelled = true;
    t.event = null;
  }

  /** Schedules the moving train's next decision; nothing while it or the belt stands. */
  private plan(t: Train | null): void {
    if (t === null) return;
    this.cancel(t);
    if (!t.moving || !this.isRunning) return;
    const ahead = t.ahead;
    const closeUp =
      ahead !== null && !ahead.moving
        ? this.tailAt(ahead) - this.belt.pitch
        : Number.POSITIVE_INFINITY;
    const station = this.nextStation(t.head.item)?.position ?? Number.POSITIVE_INFINITY;
    const goal = Math.min(this.belt.length, station, closeUp);
    const delay = goal - this.headAt(t);
    if (delay < 0) throw new TorvelError("internal", `${this.id}: train passed its stop`);
    t.event = this.ctx.schedule(delay, Phase.Departure, this, () => this.arrive(t));
  }

  /** The train's head reached its station, the end, or the train ahead. */
  private arrive(t: Train): void {
    t.event = null;
    const at = this.headAt(t);
    const head = t.head;
    const station = this.nextStation(head.item);
    if (station !== undefined && station.position === at) {
      this.stop(t);
      const halts = this.startStation(head.item, () => this.stationDone(head)).stopsBelt;
      if (halts) {
        this.halts++;
        this.setRunning(false);
      }
      this.plan(t.behind);
    } else if (at === this.belt.length) {
      this.ctx.record("finish", this.id, head.item.entity);
      if (this.leave(head.item)) this.dropHead(t);
      else {
        this.stop(t);
        t.blocked = true;
        this.plan(t.behind);
      }
    } else {
      const ahead = t.ahead;
      if (ahead === null || ahead.moving || this.tailAt(ahead) - this.belt.pitch !== at)
        throw new TorvelError("internal", `${this.id}: train stopped with nothing ahead`);
      this.join(ahead, t);
    }
    this.armEntry();
  }

  /** The head left the belt; the rest of the train goes on (or restarts, if it stood). */
  private dropHead(t: Train): void {
    const head = t.head;
    const next = head.behind;
    head.behind = null;
    if (next !== null) next.ahead = null;
    if (t.count === 1 || next === null) {
      this.unlinkTrain(t);
      this.plan(t.behind);
      return;
    }
    const at = this.headAt(t) - this.belt.pitch;
    t.head = next;
    t.count--;
    this.restart(t, at);
    this.plan(t);
    this.plan(t.behind);
  }

  override dispatch(): void {
    const t = this.front;
    if (t === null || !t.blocked) return;
    if (!this.leave(t.head.item)) return;
    t.blocked = false;
    this.dropHead(t);
    this.armEntry();
  }

  private stationDone(head: Car): void {
    const t = head.train;
    const station = this.belt.stations[head.item.nextStation - 1];
    if (station?.stopsBelt) {
      this.halts--;
      this.setRunning(this.halts === 0);
    }
    const at = this.headAt(t);
    if (t.count > 1) {
      // The finished item goes on alone; the rest follow one pitch behind and stop at the
      // station in turn.
      const alone: Train = {
        head,
        tail: head,
        count: 1,
        moving: false,
        anchor: at,
        blocked: false,
        event: null,
        ahead: t.ahead,
        behind: t,
      };
      if (t.ahead === null) this.front = alone;
      else t.ahead.behind = alone;
      t.ahead = alone;
      const next = head.behind as Car;
      t.head = next;
      t.count--;
      head.train = alone;
      this.restart(alone, at);
      this.restart(t, at - this.belt.pitch);
      this.plan(alone);
    } else this.restart(t, at);
    this.plan(t);
    this.plan(t.behind);
    this.armEntry();
  }

  /** `t` closed up on the stopped train `ahead`: they become one, kept in the larger object. */
  private join(ahead: Train, t: Train): void {
    const [big, small] = ahead.count >= t.count ? [ahead, t] : [t, ahead];
    for (let c: Car | null = small.head; c !== null && c.train === small; c = c.behind)
      c.train = big;
    const merged = {
      head: ahead.head,
      tail: t.tail,
      count: ahead.count + t.count,
      moving: false,
      anchor: ahead.anchor,
      blocked: ahead.blocked,
      event: null,
      ahead: ahead.ahead,
      behind: t.behind,
    };
    this.cancel(small);
    Object.assign(big, merged);
    if (big.ahead === null) this.front = big;
    else big.ahead.behind = big;
    if (big.behind === null) this.back = big;
    else big.behind.ahead = big;
    this.plan(big.behind);
  }

  private unlinkTrain(t: Train): void {
    this.cancel(t);
    if (t.ahead === null) this.front = t.behind;
    else t.ahead.behind = t.behind;
    if (t.behind === null) this.back = t.ahead;
    else t.behind.ahead = t.ahead;
  }

  protected accept(e: Entity): void {
    const item = this.newItem(e);
    const last = this.back;
    if (last !== null && this.tailAt(last) === this.belt.pitch) {
      const car: Car = { item, ahead: last.tail, behind: null, train: last };
      last.tail.behind = car;
      last.tail = car;
      last.count++;
    } else {
      const t = {
        count: 1,
        moving: true,
        anchor: this.travelled(),
        blocked: false,
        event: null,
        ahead: last,
        behind: null,
      } as Omit<Train, "head" | "tail"> as Train;
      const car: Car = { item, ahead: last?.tail ?? null, behind: null, train: t };
      t.head = car;
      t.tail = car;
      if (last === null) this.front = t;
      else {
        last.behind = t;
        last.tail.behind = car;
      }
      this.back = t;
      this.plan(t);
    }
    this.armEntry();
  }

  protected runningChanged(): void {
    for (let t = this.front; t !== null; t = t.behind) this.plan(t);
  }

  protected tail(): { position: number; moving: boolean } | null {
    const t = this.back;
    return t === null ? null : { position: this.tailAt(t), moving: t.moving };
  }

  protected blockedAtEnd(): boolean {
    return this.front?.blocked ?? false;
  }

  protected waitingAtEnd(): BeltItem | null {
    return this.front?.blocked === true ? this.front.head.item : null;
  }

  /** Takes an item out (preemption scrapping it): its train splits around the gap. */
  protected remove(e: Entity): void {
    let car: Car | null = this.front?.head ?? null;
    while (car !== null && car.item.entity !== e) car = car.behind;
    if (car === null) return;
    const t = car.train;
    let index = 0;
    for (let c = t.head; c !== car; c = c.behind as Car) index++;
    const at = this.headAt(t) - index * this.belt.pitch;
    if (car.item.station !== null) {
      if (this.nextStation(car.item)?.stopsBelt) this.halts--;
      this.cancelStation(car.item);
    }
    if (car.ahead !== null) car.ahead.behind = car.behind;
    if (car.behind !== null) car.behind.ahead = car.ahead;
    const rest = t.count - index - 1;
    if (rest > 0) {
      const head = car.behind as Car;
      const split: Train = {
        head,
        tail: t.tail,
        count: rest,
        moving: true,
        anchor: this.travelled() - (at - this.belt.pitch),
        blocked: false,
        event: null,
        ahead: t,
        behind: t.behind,
      };
      for (let c: Car | null = head; c !== null && c.train === t; c = c.behind) c.train = split;
      if (t.behind === null) this.back = split;
      else t.behind.ahead = split;
      t.behind = split;
    }
    if (index === 0) this.unlinkTrain(t);
    else {
      t.tail = car.ahead as Car;
      t.count = index;
    }
    this.setRunning(this.halts === 0);
    this.runningChanged();
    this.armEntry();
  }

  contents(out: EntityView[]): void {
    for (let t = this.front; t !== null; t = t.behind) {
      let at = this.headAt(t);
      for (let c: Car | null = t.head, k = 0; c !== null && k < t.count; c = c.behind, k++) {
        this.view(c.item, at, t.moving, out);
        at -= this.belt.pitch;
      }
    }
  }
}
