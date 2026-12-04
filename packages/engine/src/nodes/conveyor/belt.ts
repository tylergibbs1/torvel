import type { EntityActivity, ObjectId, ObjectState } from "@torvel/contracts";
import { type EntityView, Phase, type SimContext, type SimEvent } from "../../context.ts";
import type { Entity } from "../../entity.ts";
import { type EngineTiming, sampleTiming } from "../../expr/index.ts";
import type { Pcg32 } from "../../rng.ts";
import { either, type Waits } from "../../waits-for.ts";
import type { FlowNode } from "../flow-node.ts";
import { type EngineDivert, type EngineMerge, JunctionNode } from "./junction.ts";

/** A station on a belt: `position` in ticks of travel from the start (> 0, ≤ length). */
export interface EngineStation {
  readonly position: number;
  readonly time: EngineTiming;
  /** Halts the whole belt while it works (always so on a non-accumulating belt). */
  readonly stopsBelt: boolean;
}

/**
 * A belt in ticks of travel at its speed: positions, the length, the pitch (item length plus
 * gap) and station positions are whole milliseconds, so every decision lands on a tick.
 */
export interface EngineBelt {
  readonly id: ObjectId;
  readonly length: number;
  readonly pitch: number;
  /** Sorted by position. */
  readonly stations: readonly EngineStation[];
  readonly merge: EngineMerge;
  readonly divert: EngineDivert;
}

/** An item on a belt. */
export interface BeltItem {
  readonly entity: Entity;
  /** Index of the next station it has not been through. */
  nextStation: number;
  /** The station working on it now finishes with this event; null between stations. */
  station: SimEvent | null;
  /** Its output, chosen when its front first reaches the end. */
  target: FlowNode | null;
}

/**
 * What both belt kinds share: the belt's own clock of travel (`travelled`, ticks the belt has
 * moved; it stands still while the belt is halted), entry one pitch behind the last item,
 * stations, and the end of the belt (docs/simulation-semantics.md, "Conveyors").
 */
export abstract class BeltNode extends JunctionNode {
  protected readonly belt: EngineBelt;
  private readonly stationRng: Pcg32;
  private clockAt = 0;
  private clockTravelled = 0;
  private running = true;
  private entryEvent: SimEvent | null = null;
  private entryClear = true;
  /** Stations working on an item now. */
  private stationsBusy = 0;

  constructor(ctx: SimContext, belt: EngineBelt) {
    super(ctx, belt.id, "conveyor", belt.merge, belt.divert);
    this.belt = belt;
    this.stationRng = ctx.stream(belt.id, "station");
  }

  /** Ticks the belt has moved since the run started. */
  protected travelled(): number {
    return this.clockTravelled + (this.running ? this.ctx.now - this.clockAt : 0);
  }

  protected get isRunning(): boolean {
    return this.running;
  }

  /** Starts or halts the belt; the subclass then reschedules what moves. */
  protected setRunning(running: boolean): void {
    if (running === this.running) return;
    this.clockTravelled = this.travelled();
    this.clockAt = this.ctx.now;
    this.running = running;
    this.runningChanged();
    this.armEntry();
  }

  protected abstract runningChanged(): void;

  /** The last item's position and whether it is moving; null on an empty belt. */
  protected abstract tail(): { readonly position: number; readonly moving: boolean } | null;

  canAccept(): boolean {
    const t = this.tail();
    return t === null || t.position >= this.belt.pitch;
  }

  /**
   * After any change: wakes the waiting inputs when the entry has just cleared, or schedules
   * the instant the last item will be one pitch in.
   */
  protected armEntry(): void {
    const t = this.tail();
    if (t === null || t.position >= this.belt.pitch) {
      this.cancelEntry();
      if (!this.entryClear) {
        this.entryClear = true;
        this.wakeUpstream();
      }
      return;
    }
    this.entryClear = false;
    if (!t.moving || !this.running) {
      this.cancelEntry();
      this.ctx.stalled(this);
      return;
    }
    const at = this.ctx.now + (this.belt.pitch - t.position);
    if (this.entryEvent?.time === at) return;
    this.cancelEntry();
    this.entryEvent = this.ctx.schedule(at - this.ctx.now, Phase.Departure, this, () => {
      this.entryEvent = null;
      this.armEntry();
    });
  }

  /** Stops the station working on a removed item. */
  protected cancelStation(item: BeltItem): void {
    if (item.station === null) return;
    item.station.cancelled = true;
    item.station = null;
    this.stationsBusy--;
  }

  /** The front item when it waits at the end for an output that refused it. */
  protected abstract waitingAtEnd(): BeltItem | null;

  /** Waits only for room for its front item: full, no item moving, no station working. */
  waitsFor(): Waits {
    const front = this.waitingAtEnd();
    if (front === null || this.canAccept()) return null;
    if (this.stationsBusy > 0 || this.tail()?.moving === true) return null;
    return either(this.roomFor(front.entity));
  }

  private cancelEntry(): void {
    if (this.entryEvent !== null) this.entryEvent.cancelled = true;
    this.entryEvent = null;
  }

  protected newItem(e: Entity): BeltItem {
    this.markEnter(e);
    this.ctx.record("enter", this.id, e);
    return { entity: e, nextStation: 0, station: null, target: null };
  }

  /** The station `item` reaches next, if any. */
  protected nextStation(item: BeltItem): EngineStation | undefined {
    return this.belt.stations[item.nextStation];
  }

  /** Starts the item's next station; `done` runs when it finishes. */
  protected startStation(item: BeltItem, done: () => void): EngineStation {
    const station = this.belt.stations[item.nextStation];
    if (station === undefined) throw new Error(`${this.id}: no station ${item.nextStation}`);
    this.ctx.record("start", this.id, item.entity);
    const ticks = sampleTiming(station.time, this.stationRng, item.entity, this.ctx.now);
    this.stationsBusy++;
    item.station = this.ctx.schedule(ticks, Phase.Departure, this, () => {
      this.stationsBusy--;
      item.station = null;
      item.nextStation++;
      this.ctx.record("finish", this.id, item.entity);
      done();
    });
    return station;
  }

  /** Offers the item at the end to its output; true when it left. */
  protected leave(item: BeltItem): boolean {
    item.target ??= this.choose(item.entity);
    return this.forward(item.entity, item.target);
  }

  /** The activity shown for an item at `position`, stopped or not. */
  protected view(item: BeltItem, position: number, moving: boolean, out: EntityView[]): void {
    const activity: EntityActivity =
      item.station !== null
        ? "processing"
        : moving && this.running
          ? "moving"
          : position >= this.belt.length
            ? "blocked"
            : "waiting";
    out.push({ entity: item.entity, activity, progress: position / this.belt.length });
  }

  protected abstract blockedAtEnd(): boolean;

  state(): ObjectState {
    if (this.blockedAtEnd()) return "blocked";
    return this.occupancyNow > 0 ? "busy" : "idle";
  }

  /** A belt that cannot take an item because its end is blocked blocks what feeds it. */
  override blocksUpstream(): boolean {
    return this.blockedAtEnd() && !this.canAccept();
  }

  capacity(): number | null {
    return Math.floor(this.belt.length / this.belt.pitch) + 1;
  }
}
