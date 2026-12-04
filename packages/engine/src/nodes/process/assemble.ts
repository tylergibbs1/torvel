import type { ObjectState } from "@torvel/contracts";
import type { EntityView, SimContext } from "../../context.ts";
import type { EngineNodeOfKind } from "../../engine-model.ts";
import type { Entity } from "../../entity.ts";
import { either, type Waits } from "../../waits-for.ts";
import { FlowNode } from "../flow-node.ts";

/**
 * Collects the bill of materials, each part type in its own line and place,
 * then replaces the parts with one entity that keeps them as members (created
 * at the oldest part's creation time, holding the units they held). Takes no
 * parts while that entity waits to leave. Entities of a type not in the bill
 * wait in a line of their own for good, holding up no part.
 */
export class AssembleNode extends FlowNode {
  private readonly have: Entity[][];
  private formed: Entity | null = null;

  private readonly spec: EngineNodeOfKind<"assemble">;

  constructor(ctx: SimContext, spec: EngineNodeOfKind<"assemble">) {
    super(ctx, spec.id, "assemble", false, spec.parts.length + 1);
    this.spec = spec;
    this.have = spec.parts.map(() => []);
  }

  private part(e: Entity): number {
    return this.spec.parts.findIndex((p) => p.type === e.type);
  }

  protected override lineOf(e: Entity): number {
    const p = this.part(e);
    return p < 0 ? this.spec.parts.length : p;
  }

  canAccept(e: Entity): boolean {
    const p = this.part(e);
    const want = this.spec.parts[p]?.quantity ?? 0;
    return this.formed === null && (this.have[p]?.length ?? want) < want;
  }

  protected accept(e: Entity): void {
    this.markEnter(e);
    this.have[this.part(e)]?.push(e);
    if (this.spec.parts.some((p, i) => this.have[i]?.length !== p.quantity)) return;
    const ctx = this.ctx;
    const members = this.have.flat();
    for (const h of this.have) h.length = 0;
    // The assembly keeps the units its parts hold.
    const held = ctx.holdings.detach(members);
    let oldest = Number.POSITIVE_INFINITY;
    for (const m of members) {
      oldest = Math.min(oldest, m.createdAt);
      ctx.retire(m);
    }
    ctx.system.consumed += members.length;
    ctx.system.created++;
    const assembly = ctx.createEntity(this.spec.outputType, oldest, this, members);
    ctx.holdings.attach(held, assembly);
    this.adjustOccupancy(1 - members.length);
    this.formed = assembly;
    ctx.record("assemble", this.id, assembly);
    ctx.requestDispatch(this);
  }

  override dispatch(): void {
    const a = this.formed;
    if (a === null || !this.forward(a)) return;
    this.formed = null;
    this.wakeUpstream();
  }

  state(): ObjectState {
    if (this.formed !== null) return "blocked";
    return this.have.some((h) => h.length > 0) ? "busy" : "idle";
  }

  contents(out: EntityView[]): void {
    for (const h of this.have)
      for (const entity of h) out.push({ entity, activity: "waiting", progress: null });
    if (this.formed) out.push({ entity: this.formed, activity: "blocked", progress: null });
  }

  protected remove(e: Entity): void {
    if (this.formed === e) this.formed = null;
    else
      for (const h of this.have) {
        const i = h.indexOf(e);
        if (i >= 0) h.splice(i, 1);
      }
  }

  capacity(): number | null {
    return this.spec.parts.reduce((n, p) => n + p.quantity, 0);
  }

  /** A finished assembly waits for room; parts waiting for the rest are not stuck on anything here. */
  waitsFor(): Waits {
    return either(this.roomFor(this.formed ?? undefined));
  }
}
