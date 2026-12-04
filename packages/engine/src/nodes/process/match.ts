import type { ObjectState } from "@torvel/contracts";
import type { EntityView, SimContext } from "../../context.ts";
import { Deque } from "../../deque.ts";
import type { EngineNodeOfKind } from "../../engine-model.ts";
import type { Entity } from "../../entity.ts";
import { either, type Waits } from "../../waits-for.ts";
import { FlowNode, finiteOrNull } from "../flow-node.ts";

type Side = 0 | 1;
/** Line for entities of neither type: they wait there for good, holding up neither side. */
const STRAYS = 2;

/**
 * Pairs an entity of the first type with the earliest waiting one of the
 * second whose key is equal (with no key, the earliest), and sends both on,
 * first-type entity first. Each type has its own line and its own capacity,
 * counting the entities of that type waiting for a partner or to leave.
 */
export class MatchNode extends FlowNode {
  private readonly waiting: readonly [Deque<Entity>, Deque<Entity>] = [new Deque(), new Deque()];
  private readonly leaving = new Deque<Entity>();
  private readonly inside: [number, number] = [0, 0];

  private readonly spec: EngineNodeOfKind<"match">;

  constructor(ctx: SimContext, spec: EngineNodeOfKind<"match">) {
    super(ctx, spec.id, "match", true, 3);
    this.spec = spec;
  }

  private side(e: Entity): Side | null {
    if (e.type === this.spec.types[0]) return 0;
    return e.type === this.spec.types[1] ? 1 : null;
  }

  protected override lineOf(e: Entity): number {
    return this.side(e) ?? STRAYS;
  }

  canAccept(e: Entity): boolean {
    const s = this.side(e);
    return s !== null && this.inside[s] < this.spec.capacity;
  }

  protected accept(e: Entity): void {
    const s = this.side(e);
    if (s === null) throw new Error(`${this.id} took entity ${e.id} of neither type`);
    this.markEnter(e);
    this.inside[s]++;
    const other = this.waiting[s === 0 ? 1 : 0];
    const partner = this.partnerOf(e, s, other);
    if (partner === undefined) {
      this.waiting[s].pushBack(e);
      return;
    }
    other.remove(partner);
    const first = s === 0 ? e : partner;
    this.leaving.pushBack(first);
    this.leaving.pushBack(s === 0 ? partner : e);
    this.ctx.record("match", this.id, first);
    this.ctx.requestDispatch(this);
  }

  private partnerOf(e: Entity, s: Side, other: Deque<Entity>): Entity | undefined {
    const keys = this.spec.keys;
    if (keys === null) return other.peekFront();
    const value = e.attrs[keys[s]];
    const otherKey = keys[s === 0 ? 1 : 0];
    for (const o of other) if (o.attrs[otherKey] === value) return o;
    return undefined;
  }

  override dispatch(): void {
    for (;;) {
      const e = this.leaving.peekFront();
      if (e === undefined || !this.forward(e)) return;
      this.leaving.popFront();
      this.left(e);
    }
  }

  private left(e: Entity): void {
    const s = this.side(e);
    if (s === null) return;
    this.inside[s]--;
    this.wakeUpstream(s);
  }

  state(): ObjectState {
    if (this.leaving.length > 0) return "blocked";
    return this.waiting[0].length + this.waiting[1].length > 0 ? "busy" : "idle";
  }

  contents(out: EntityView[]): void {
    for (const w of this.waiting)
      for (const entity of w) out.push({ entity, activity: "waiting", progress: null });
    for (const entity of this.leaving) out.push({ entity, activity: "blocked", progress: null });
  }

  protected remove(e: Entity): void {
    if (!this.leaving.remove(e)) for (const w of this.waiting) w.remove(e);
    this.left(e);
  }

  capacity(): number | null {
    return finiteOrNull(this.spec.capacity * 2);
  }

  /** A matched pair waits for room; entities waiting for a partner are not stuck on anything here. */
  waitsFor(): Waits {
    return either(this.roomFor(this.leaving.peekFront()));
  }
}
