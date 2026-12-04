import type { ObjectId, ObjectMetrics, ObjectState } from "@torvel/contracts";
import { type EntityView, Phase, type SimContext } from "../../context.ts";
import { Deque } from "../../deque.ts";
import type { EnginePriority } from "../../engine-model.ts";
import type { Entity } from "../../entity.ts";
import { evaluate, type FieldExpr, MISSING } from "../../expr/index.ts";
import { rankOf } from "../../priority.ts";
import type { Pcg32 } from "../../rng.ts";
import { roundHalfEven } from "../../rounding.ts";
import { sampleTicks, type TickDistribution } from "../../sampling.ts";
import { either, type Waits } from "../../waits-for.ts";
import { FlowNode } from "../flow-node.ts";
import { type Leg, UnitUse } from "./units.ts";

/** Which free slot a load takes (docs/simulation-semantics.md, "Storage and lifting"). */
export type EnginePutAway =
  | { readonly kind: "nearest" }
  | { readonly kind: "random" }
  | {
      readonly kind: "zoned";
      /** The text attribute's index per entity type; null where the type lacks it. */
      readonly attributeIndexByType: readonly (number | null)[];
      /** Each value's slots, nearest first (class shares and aisle ranges both compile to this). */
      readonly zones: readonly { readonly value: string; readonly slots: readonly number[] }[];
    }
  | { readonly kind: "expression"; readonly slot: FieldExpr };

export type EnginePick =
  | { readonly kind: "fifo" | "lifo" | "nearest" }
  | { readonly kind: "attribute"; readonly priority: EnginePriority };

/** Where each slot is and how fast a unit moves, so blockers can be moved slot to slot. */
export interface EngineRelocate {
  /** Every slot's place in address order, metres: x across aisles, y along, z up. */
  readonly places: readonly { readonly x: number; readonly y: number; readonly z: number }[];
  /** Metres per second. */
  readonly horizontal: number;
  readonly vertical: number;
  readonly simultaneous: boolean;
}

export interface EngineRack {
  readonly id: ObjectId;
  readonly next: number;
  /** Every slot in address order: its one-way trip from the I/O point and the loads it holds. */
  readonly slots: readonly { readonly trip: number; readonly capacity: number }[];
  /** Slot indices by trip, then address. */
  readonly byTrip: readonly number[];
  readonly units: number;
  readonly handle: number;
  readonly putAway: EnginePutAway;
  readonly pick: EnginePick;
  readonly dwell: TickDistribution | null;
  /** Null: a load behind others waits until they leave. */
  readonly relocate: EngineRelocate | null;
}

interface Load {
  readonly entity: Entity;
  /** Its slot; a relocated blocker changes it. */
  slot: number;
  storedAt: number;
  readyAt: number;
}

interface Slot {
  /** Stored loads, bottom first: only the last can be taken. */
  readonly stack: Load[];
  /** Loads on their way in (reserved, put-away not finished). */
  incoming: number;
  /** Put-aways or retrievals under way at this slot. */
  active: number;
}

/**
 * A rack or floor store: slots chosen by the put-away rule on entry, handling units that store
 * and retrieve one load per job from the I/O point, and a pick rule for which load leaves next.
 */
export class RackNode extends FlowNode {
  private readonly spec: EngineRack;
  private readonly slots: Slot[];
  private readonly zones: ReadonlyMap<string, readonly number[]>;
  /** Slots whose top load is stored, ready and free to take. */
  private readonly offered = new Set<number>();
  private readonly putAways = new Deque<Load>();
  private readonly outbound = new Deque<Load>();
  private readonly loads = new Map<Entity, Load>();
  private readonly handlers: UnitUse;
  private readonly rng: Pcg32;
  private readonly dwellRng: Pcg32;
  private readonly total: number;
  private held = 0;

  constructor(ctx: SimContext, spec: EngineRack) {
    super(ctx, spec.id, "rack", true);
    this.spec = spec;
    this.slots = spec.slots.map(() => ({ stack: [], incoming: 0, active: 0 }));
    this.total = spec.slots.reduce((n, s) => n + s.capacity, 0);
    this.zones = new Map(
      spec.putAway.kind === "zoned" ? spec.putAway.zones.map((z) => [z.value, z.slots]) : [],
    );
    this.handlers = new UnitUse(ctx, this, spec.units);
    this.rng = ctx.stream(spec.id, "putAway");
    this.dwellRng = ctx.stream(spec.id, "dwell");
  }

  canAccept(): boolean {
    return this.held < this.total;
  }

  private hasRoom(i: number): boolean {
    const s = this.slots[i] as Slot;
    return s.stack.length + s.incoming < (this.spec.slots[i]?.capacity ?? 0);
  }

  private nearestFree(among: readonly number[] = this.spec.byTrip): number | null {
    for (const i of among) if (this.hasRoom(i)) return i;
    return null;
  }

  private choose(e: Entity): number {
    const rule = this.spec.putAway;
    const n = this.spec.slots.length;
    switch (rule.kind) {
      case "random": {
        let free = 0;
        for (let i = 0; i < n; i++) if (this.hasRoom(i)) free++;
        let k = Math.floor(this.rng.nextOpen01() * free);
        for (let i = 0; i < n; i++) if (this.hasRoom(i) && k-- === 0) return i;
        break;
      }
      case "zoned": {
        const attr = rule.attributeIndexByType[e.type];
        const value = attr === null || attr === undefined ? undefined : e.attrs[attr];
        const zone = typeof value === "string" ? this.zones.get(value) : undefined;
        const inZone = zone === undefined ? null : this.nearestFree(zone);
        if (inZone !== null) return inZone;
        break;
      }
      case "expression": {
        const env = { entity: e, now: this.ctx.now, rng: this.rng };
        const v = evaluate(rule.slot.expr, env, rule.slot.where);
        if (v === MISSING || typeof v !== "number" || !Number.isFinite(v)) break;
        const first = Math.min(n, Math.max(1, roundHalfEven(v))) - 1;
        for (let k = 0; k < n; k++) {
          const i = (first + k) % n;
          if (this.hasRoom(i)) return i;
        }
        break;
      }
      case "nearest":
        break;
    }
    const nearest = this.nearestFree();
    if (nearest === null) throw new Error(`${this.id}: took a load with no free slot`);
    return nearest;
  }

  protected accept(e: Entity): void {
    this.markEnter(e);
    this.ctx.record("enter", this.id, e);
    const slot = this.choose(e);
    (this.slots[slot] as Slot).incoming++;
    this.held++;
    const load: Load = { entity: e, slot, storedAt: -1, readyAt: -1 };
    this.loads.set(e, load);
    this.ctx.placed(this.id, e, slot);
    this.putAways.pushBack(load);
    this.ctx.requestDispatch(this);
  }

  /** Loads of `s` a retrieval may take: the front one, or any when blockers are relocated. */
  private takeable(s: Slot): readonly Load[] {
    if (this.spec.relocate !== null) return s.stack;
    const top = s.stack[s.stack.length - 1];
    return top === undefined ? [] : [top];
  }

  /** Recomputes whether `slot` offers a ready load. */
  private refresh(slot: number): void {
    const s = this.slots[slot] as Slot;
    const ready = s.active === 0 && this.takeable(s).some((l) => l.readyAt <= this.ctx.now);
    if (ready) this.offered.add(slot);
    else this.offered.delete(slot);
  }

  /** Free positions in slots no unit is working at. */
  private idleRoom(slot: number): number {
    const s = this.slots[slot] as Slot;
    if (s.active > 0) return 0;
    return (this.spec.slots[slot]?.capacity ?? 0) - s.stack.length - s.incoming;
  }

  /** The load the pick rule takes next, or null. */
  private candidate(): Load | null {
    let best: Load | null = null;
    let bestKey = 0;
    let room = -1;
    for (const slot of this.offered) {
      const s = this.slots[slot] as Slot;
      for (const [at, load] of this.takeable(s).entries()) {
        if (load.readyAt > this.ctx.now) continue;
        const blockers = this.spec.relocate === null ? 0 : s.stack.length - 1 - at;
        if (blockers > 0) {
          if (room < 0) {
            room = 0;
            for (let i = 0; i < this.spec.slots.length; i++) room += this.idleRoom(i);
          }
          if (room - this.idleRoom(slot) < blockers) continue;
        }
        const key = this.keyOf(load, slot);
        if (
          best === null ||
          key < bestKey ||
          (key === bestKey &&
            (load.storedAt < best.storedAt ||
              (load.storedAt === best.storedAt && load.slot < best.slot)))
        ) {
          best = load;
          bestKey = key;
        }
      }
    }
    return best;
  }

  private keyOf(load: Load, slot: number): number {
    const pick = this.spec.pick;
    let key: number;
    switch (pick.kind) {
      case "fifo":
        key = load.storedAt;
        break;
      case "lifo":
        key = -load.storedAt;
        break;
      case "nearest":
        key = this.spec.slots[slot]?.trip ?? 0;
        break;
      case "attribute":
        key = -rankOf(pick.priority, load.entity);
        break;
    }
    return key;
  }

  override dispatch(): void {
    while (this.outbound.length > 0) {
      const load = this.outbound.peekFront() as Load;
      if (!this.forward(load.entity)) break;
      this.outbound.popFront();
      this.loads.delete(load.entity);
      this.held--;
      this.wakeUpstream();
    }
    while (this.handlers.free > 0) {
      const out = this.outbound.length === 0 ? this.candidate() : null;
      if (out !== null) this.retrieve(out);
      else {
        const put = this.nextPutAway();
        if (put === null) break;
        this.putAways.remove(put);
        this.store(put);
      }
    }
  }

  /** The oldest load waiting to be put away whose slot no unit is working at. */
  private nextPutAway(): Load | null {
    for (const load of this.putAways) if ((this.slots[load.slot] as Slot).active === 0) return load;
    return null;
  }

  private trip(slot: number): number {
    return this.spec.slots[slot]?.trip ?? 0;
  }

  private store(load: Load): void {
    const s = this.slots[load.slot] as Slot;
    s.active++;
    this.refresh(load.slot);
    const trip = this.trip(load.slot);
    this.handlers.begin();
    this.ctx.changed(this);
    this.handlers.run(
      [
        { ticks: trip, travel: true },
        {
          ticks: this.spec.handle,
          travel: false,
          after: () => {
            s.incoming--;
            s.active--;
            s.stack.push(load);
            load.storedAt = this.ctx.now;
            const dwell =
              this.spec.dwell === null ? 0 : sampleTicks(this.spec.dwell, this.dwellRng);
            load.readyAt = this.ctx.now + dwell;
            this.refresh(load.slot);
            if (dwell > 0)
              this.ctx.schedule(dwell, Phase.Departure, this, () => {
                this.refresh(load.slot);
                this.ctx.requestDispatch(this);
              });
          },
        },
        { ticks: trip, travel: true },
      ],
      () => this.free(),
    );
  }

  /** Ticks between two slots: back to the front cross aisle when they are in different aisles. */
  private between(r: EngineRelocate, a: number, b: number): number {
    const p = r.places[a];
    const q = r.places[b];
    if (p === undefined || q === undefined) return 0;
    const along = p.x === q.x ? Math.abs(p.y - q.y) : p.y + q.y;
    const across = (Math.abs(p.x - q.x) + along) / r.horizontal;
    const up = Math.abs(p.z - q.z) / r.vertical;
    return roundHalfEven((r.simultaneous ? Math.max(across, up) : across + up) * 1000);
  }

  /** The free slot nearest `from` by move time that no unit works at; ties to address order. */
  private relocationTarget(r: EngineRelocate, from: number): number {
    let best = -1;
    let bestTicks = 0;
    for (let j = 0; j < this.spec.slots.length; j++) {
      if (j === from || this.idleRoom(j) <= 0) continue;
      const t = this.between(r, from, j);
      if (best < 0 || t < bestTicks) {
        best = j;
        bestTicks = t;
      }
    }
    if (best < 0) throw new Error(`${this.id}: no free slot to relocate to`);
    return best;
  }

  /** Moves each load in front of `load`, front first, to its own target slot. */
  private relocations(load: Load): Leg[] {
    const r = this.spec.relocate;
    const s = this.slots[load.slot] as Slot;
    const front = s.stack.slice(s.stack.indexOf(load) + 1).reverse();
    if (r === null || front.length === 0) return [];
    const from = load.slot;
    return front.flatMap((blocker): Leg[] => {
      const to = this.relocationTarget(r, from);
      const target = this.slots[to] as Slot;
      target.incoming++;
      target.active++;
      this.refresh(to);
      const move = this.between(r, from, to);
      return [
        { ticks: this.spec.handle, travel: false },
        { ticks: move, travel: true },
        {
          ticks: this.spec.handle,
          travel: false,
          after: () => {
            s.stack.splice(s.stack.indexOf(blocker), 1);
            target.incoming--;
            target.active--;
            target.stack.push(blocker);
            blocker.slot = to;
            this.ctx.entered(this.id, blocker.entity);
            this.ctx.placed(this.id, blocker.entity, to);
            this.refresh(to);
          },
        },
        { ticks: move, travel: true },
      ];
    });
  }

  private retrieve(load: Load): void {
    const s = this.slots[load.slot] as Slot;
    s.active++;
    this.offered.delete(load.slot);
    const trip = this.trip(load.slot);
    this.handlers.begin();
    this.ctx.changed(this);
    this.handlers.run(
      [
        { ticks: trip, travel: true },
        ...this.relocations(load),
        { ticks: this.spec.handle, travel: false },
        { ticks: trip, travel: true },
      ],
      () => {
        s.stack.splice(s.stack.indexOf(load), 1);
        s.active--;
        this.refresh(load.slot);
        this.ctx.record("finish", this.id, load.entity);
        this.outbound.pushBack(load);
        this.free();
      },
    );
  }

  private free(): void {
    this.handlers.end();
    this.ctx.changed(this);
    this.dispatch();
  }

  protected remove(e: Entity): void {
    const load = this.loads.get(e);
    if (load === undefined) return;
    this.loads.delete(e);
    this.held--;
    const s = this.slots[load.slot] as Slot;
    const at = s.stack.indexOf(load);
    if (at >= 0) s.stack.splice(at, 1);
    else if (!this.outbound.remove(load)) {
      this.putAways.remove(load);
      s.incoming--;
    }
    this.refresh(load.slot);
  }

  /**
   * Room frees only when a retrieved load leaves, so a load waiting at the I/O point waits for
   * room downstream whatever else runs: no retrieval starts behind it, and put-aways and dwells
   * ending free nothing. With none waiting there, a ready load is retrieved or a dwell is running.
   */
  waitsFor(): Waits {
    return either(this.roomFor(this.outbound.peekFront()?.entity));
  }

  state(): ObjectState {
    if (this.outbound.length > 0 && this.handlers.inUse === 0) return "blocked";
    if (this.handlers.inUse > 0) return "busy";
    return "idle";
  }

  override blocksUpstream(): boolean {
    return !this.canAccept();
  }

  contents(out: EntityView[]): void {
    for (const load of this.loads.values())
      out.push({
        entity: load.entity,
        activity: load.storedAt < 0 ? "moving" : "held",
        progress: null,
      });
  }

  capacity(): number | null {
    return this.total;
  }

  override resetStats(t: number): void {
    super.resetStats(t);
    this.handlers.reset(t);
  }

  override metrics(now: number, windowMs: number): ObjectMetrics {
    return this.handlers.metrics(super.metrics(now, windowMs), now, windowMs);
  }
}
