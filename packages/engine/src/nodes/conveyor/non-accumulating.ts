import { type EntityView, Phase, type SimContext, type SimEvent } from "../../context.ts";
import { Deque } from "../../deque.ts";
import type { Entity } from "../../entity.ts";
import { type BeltItem, BeltNode, type EngineBelt } from "./belt.ts";

/** An item and the belt travel at which it entered: its position is `travelled() - anchor`. */
interface Riding {
  readonly item: BeltItem;
  readonly anchor: number;
}

/**
 * A belt whose items all move together. It halts while its front item waits at the end or a
 * station works, and only the soonest decision (an item reaching its station or the end) is
 * ever scheduled.
 */
export class NonAccumulatingBelt extends BeltNode {
  private readonly items = new Deque<Riding>();
  private blocked = false;
  private working = 0;
  private next: SimEvent | null = null;

  constructor(ctx: SimContext, belt: EngineBelt) {
    super(ctx, belt);
  }

  private position(r: Riding): number {
    return this.travelled() - r.anchor;
  }

  /** Where the item stops next: its next station, else the end. */
  private goal(item: BeltItem): number {
    return this.nextStation(item)?.position ?? this.belt.length;
  }

  protected tail(): { position: number; moving: boolean } | null {
    const r = this.items.peekBack();
    return r === undefined ? null : { position: this.position(r), moving: this.isRunning };
  }

  protected accept(e: Entity): void {
    this.items.pushBack({ item: this.newItem(e), anchor: this.travelled() });
    this.refresh();
  }

  protected runningChanged(): void {
    this.plan();
  }

  /** Halts or starts the belt from its reasons, then plans the next decision. */
  private refresh(): void {
    this.setRunning(!this.blocked && this.working === 0);
    this.plan();
    this.armEntry();
  }

  private plan(): void {
    if (this.next !== null) this.next.cancelled = true;
    this.next = null;
    if (!this.isRunning || this.items.length === 0) return;
    let soonest = Number.POSITIVE_INFINITY;
    for (const r of this.items) soonest = Math.min(soonest, this.goal(r.item) - this.position(r));
    this.next = this.ctx.schedule(soonest, Phase.Departure, this, () => this.onDecision());
  }

  /** Items at their station start it, in belt order; the front item at the end leaves. */
  private onDecision(): void {
    this.next = null;
    let front = true;
    for (const r of this.items) {
      const at = this.position(r);
      if (at === this.goal(r.item)) {
        if (this.nextStation(r.item) !== undefined) {
          this.working++;
          this.startStation(r.item, () => {
            this.working--;
            this.refresh();
          });
        } else if (front) {
          this.ctx.record("finish", this.id, r.item.entity);
          this.blocked = true;
        }
      }
      front = false;
    }
    if (this.blocked) this.tryLeave();
    this.refresh();
  }

  /** The blocked front item offers itself again; true when it left. */
  private tryLeave(): boolean {
    const r = this.items.peekFront();
    if (r === undefined || !this.leave(r.item)) return false;
    this.items.popFront();
    this.blocked = false;
    return true;
  }

  override dispatch(): void {
    if (this.blocked && this.tryLeave()) this.refresh();
  }

  protected blockedAtEnd(): boolean {
    return this.blocked;
  }

  protected waitingAtEnd(): BeltItem | null {
    return this.blocked ? (this.items.peekFront()?.item ?? null) : null;
  }

  protected remove(e: Entity): void {
    const r = [...this.items].find((x) => x.item.entity === e);
    if (r === undefined) return;
    if (r.item.station !== null) {
      this.cancelStation(r.item);
      this.working--;
    }
    if (this.items.peekFront() === r) this.blocked = false;
    this.items.remove(r);
    this.refresh();
  }

  contents(out: EntityView[]): void {
    for (const r of this.items) this.view(r.item, this.position(r), true, out);
  }
}
