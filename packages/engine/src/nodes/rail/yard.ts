import type { ObjectState } from "@torvel/contracts";
import type { SimContext } from "../../context.ts";
import type { EngineNodeOfKind } from "../../engine-model.ts";
import type { Entity } from "../../entity.ts";
import type { Waits, WaitsFor } from "../../waits-for.ts";
import { FlowNode, holdsNothing } from "../flow-node.ts";
import { YardNet } from "./net.ts";

/**
 * A train or standing cars: whatever holds a block. Its `label` names it in messages and in
 * deadlock reports (`train "t1"`, `cars left by train "t1" on track "a"`).
 */
export type BlockHolder = WaitsFor;

/** A train waiting for a block: told when the interlocking grants it. */
export interface BlockWaiter extends BlockHolder {
  granted(track: number): void;
}

interface Waiting {
  readonly who: BlockWaiter;
  /** Holders it may share the block with (cars it is about to couple). */
  readonly shares: (h: BlockHolder) => boolean;
}

type Spec = EngineNodeOfKind<"railYard">;

/**
 * A rail yard's interlocking (docs/simulation-semantics.md, "Rail"): every track is a block
 * that one train holds at a time, from the moment its route is set into it until its rear
 * leaves it; trains waiting for a block get it in the order they asked. Switches are thrown
 * as routes are set. Not a place entities enter.
 */
export class RailYardNode extends FlowNode {
  readonly net: YardNet;
  private readonly holders: Set<BlockHolder>[];
  private readonly queues: Waiting[][];
  private readonly reverse: boolean[];
  private readonly spec: Spec;

  constructor(ctx: SimContext, spec: Spec) {
    super(ctx, spec.id, "railYard", false);
    this.spec = spec;
    this.net = new YardNet(spec.net);
    this.holders = spec.net.tracks.map(() => new Set());
    this.queues = spec.net.tracks.map(() => []);
    this.reverse = spec.net.switches.map((s) => s.reverseAtStart);
  }

  trackId(track: number): string {
    return this.spec.net.tracks[track]?.id ?? String(track);
  }

  private free(track: number, shares: (h: BlockHolder) => boolean, who: BlockHolder): boolean {
    for (const h of this.holders[track] ?? []) if (h !== who && !shares(h)) return false;
    return true;
  }

  /** Takes `track` for `who` if nobody else holds it (bar holders it `shares` with). */
  take(
    track: number,
    who: BlockHolder,
    shares: (h: BlockHolder) => boolean = () => false,
  ): boolean {
    const queue = this.queues[track] ?? [];
    if (queue.length > 0 && queue[0]?.who !== who) return false;
    if (!this.free(track, shares, who)) return false;
    this.holders[track]?.add(who);
    this.ctx.changed(this);
    return true;
  }

  /** Puts down `track` as held by `who` without asking: a start position or a split. */
  hold(track: number, who: BlockHolder): void {
    this.holders[track]?.add(who);
  }

  /** `who` waits for `track`; it is granted in turn when the holders let go. */
  wait(track: number, who: BlockWaiter, shares: (h: BlockHolder) => boolean): void {
    this.queues[track]?.push({ who, shares });
  }

  release(track: number, who: BlockHolder): void {
    const held = this.holders[track];
    if (held === undefined || !held.delete(who)) return;
    if (held.size === 0) this.mark(track, "free");
    this.ctx.changed(this);
    this.grantWaiting(track);
  }

  private grantWaiting(track: number): void {
    const queue = this.queues[track] ?? [];
    for (;;) {
      const head = queue[0];
      if (head === undefined || !this.free(track, head.shares, head.who)) return;
      queue.shift();
      this.holders[track]?.add(head.who);
      head.who.granted(track);
    }
  }

  /** Who holds `track`. */
  holdersOf(track: number): readonly BlockHolder[] {
    return [...(this.holders[track] ?? [])];
  }

  mark(track: number, state: "free" | "reserved" | "occupied"): void {
    this.ctx.railBlock({ yard: this.id, track: this.trackId(track), state });
  }

  /**
   * Sets the switch at `node`, if any, for running between tracks `x` and `y`; the ticks until
   * it stands right (its throw time when it has to move, else 0).
   */
  setSwitch(node: number, x: number, y: number): number {
    const at = this.spec.net.switches.findIndex((s) => s.node === node);
    const sw = this.spec.net.switches[at];
    if (sw === undefined) return 0;
    const branch = x === sw.toe ? y : x;
    const wantReverse = branch === sw.reverse;
    if (this.reverse[at] === wantReverse) return 0;
    this.reverse[at] = wantReverse;
    this.ctx.record("switchThrow", this.id, null);
    return sw.throwTicks;
  }

  /** Whether the switch at `node` stands reverse; null when the node has none. */
  switchReversed(node: number): boolean | null {
    const at = this.spec.net.switches.findIndex((s) => s.node === node);
    return at < 0 ? null : (this.reverse[at] ?? false);
  }

  /** Every train waiting for a block: a release may grant any of them. */
  waiting(): BlockWaiter[] {
    return this.queues.flatMap((q) => q.map((w) => w.who));
  }

  /** Holds no entity; its trains report their own waits. */
  waitsFor(): Waits {
    return null;
  }

  // ---------------------------------------------------------------- FlowNode

  canAccept(): boolean {
    return false;
  }

  protected accept(e: Entity): void {
    holdsNothing(this, e);
  }

  protected remove(e: Entity): never {
    holdsNothing(this, e);
  }

  contents(): void {}

  capacity(): number | null {
    return null;
  }

  state(): ObjectState {
    return this.holders.some((h) => h.size > 0) ? "busy" : "idle";
  }
}
