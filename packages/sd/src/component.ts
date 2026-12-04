import { type ContinuousComponent, TICKS_PER_UNIT, timeUnitOf } from "@torvel/stepper";
import type { CompiledSd } from "./compile.ts";
import type { Integrator } from "./integrate.ts";
import type { Var } from "./resolve.ts";
import type { SdMethod } from "./schema.ts";

export class SdComponentError extends Error {
  override readonly name = "SdComponentError";
}

/**
 * A system dynamics model as a fixed-step part of a hybrid run (docs/hybrid-time.md).
 * Its step is dt in model time units converted to ticks; discrete events read and
 * change it between steps (zero-order hold).
 */
export class SdComponent implements ContinuousComponent {
  readonly stepTicks: number;
  /** Tick of the model's start time. */
  readonly startTick: number;
  private readonly run: Integrator;
  private readonly next: Float64Array;

  readonly id: string;
  private readonly compiled: CompiledSd;

  constructor(id: string, compiled: CompiledSd, method?: SdMethod) {
    this.id = id;
    this.compiled = compiled;
    const { units, dt, start } = compiled.model.time;
    const unit = timeUnitOf(units);
    if (unit === undefined) {
      throw new SdComponentError(`time units "${units}" are not a clock unit (second … year)`);
    }
    const ticks = dt * TICKS_PER_UNIT[unit];
    if (!Number.isInteger(ticks)) {
      throw new SdComponentError(`dt ${dt} ${units} is not a whole number of milliseconds`);
    }
    this.stepTicks = ticks;
    this.startTick = Math.round(start * TICKS_PER_UNIT[unit]);
    this.run = compiled.start(method);
    this.next = new Float64Array(compiled.resolved.stateSize);
  }

  private variable(name: string, kinds: readonly Var["kind"][]): Var {
    const v = this.compiled.variable(name);
    if (v === undefined || !kinds.includes(v.kind)) {
      throw new SdComponentError(`${name} is not a ${kinds.join(" or ")} of this model`);
    }
    return v;
  }

  prepare(to: number): void {
    if (to !== this.startTick + (this.run.index + 1) * this.stepTicks) {
      throw new SdComponentError(`asked to step to ${to}, out of turn`);
    }
    this.run.prepare(this.next);
  }

  commit(): void {
    this.run.commit(this.next);
  }

  /** Model time of the held state. */
  get time(): number {
    return this.run.time;
  }

  /** A variable's value at the last step (or after the last discrete change). */
  get(name: string): number {
    const v = this.variable(name, ["stock", "flow", "aux", "parameter"]);
    return v.kind === "stock" ? this.run.stock(v.slot) : this.run.runtime.value(v.slot);
  }

  setParameter(name: string, value: number): void {
    this.run.runtime.setParameter(this.variable(name, ["parameter"]).slot, value);
    this.run.refresh();
  }

  addToStock(name: string, delta: number): void {
    this.run.addToStock(this.variable(name, ["stock"]).slot, delta);
  }
}
