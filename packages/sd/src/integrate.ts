import type { SdRuntime } from "./runtime.ts";
import type { SdMethod } from "./schema.ts";

/**
 * Fixed-step integration of the stock vector.
 * Euler: x(t+h) = x(t) + h·f(x(t), t) — first order, global error O(h).
 * RK4: the classical fourth-order Runge–Kutta (Hairer, Nørsett & Wanner, Solving
 * Ordinary Differential Equations I, 1993, §II.1) — global error O(h⁴).
 * Time is start + k·dt, never accumulated, so it does not drift.
 */
export class Integrator {
  private state: Float64Array;
  private readonly k1: Float64Array;
  private readonly k2: Float64Array;
  private readonly k3: Float64Array;
  private readonly k4: Float64Array;
  private readonly tmp: Float64Array;
  /** Steps taken so far. */
  index = 0;

  readonly runtime: SdRuntime;
  readonly method: SdMethod;

  constructor(runtime: SdRuntime, method: SdMethod) {
    this.runtime = runtime;
    this.method = method;
    this.state = runtime.initialState();
    const n = this.state.length;
    this.k1 = new Float64Array(n);
    this.k2 = new Float64Array(n);
    this.k3 = new Float64Array(n);
    this.k4 = new Float64Array(n);
    this.tmp = new Float64Array(n);
    this.refresh();
  }

  get time(): number {
    return this.runtime.clock.start + this.index * this.runtime.clock.dt;
  }

  /** Stock (state) value by slot. */
  stock(slot: number): number {
    return this.state[slot] as number;
  }

  /** Adds `delta` to a stock now (a discrete event's jump); flows and auxes follow. */
  addToStock(slot: number, delta: number): void {
    this.state[slot] = (this.state[slot] as number) + delta;
    this.refresh();
  }

  /** Recomputes every flow and aux for the current state, so `runtime.value` is current. */
  refresh(): void {
    const t = this.time;
    this.runtime.derivative(this.state, t, t, this.k1);
  }

  /** Computes the state one step ahead into `next` without changing the current state. */
  prepare(next: Float64Array): void {
    const { runtime, state, k1, k2, k3, k4, tmp } = this;
    const h = runtime.clock.dt;
    const t = this.time;
    runtime.derivative(state, t, t, k1);
    const n = state.length;
    if (this.method === "euler") {
      for (let i = 0; i < n; i++) next[i] = (state[i] as number) + h * (k1[i] as number);
      return;
    }
    const half = h / 2;
    for (let i = 0; i < n; i++) tmp[i] = (state[i] as number) + half * (k1[i] as number);
    runtime.derivative(tmp, t + half, t, k2);
    for (let i = 0; i < n; i++) tmp[i] = (state[i] as number) + half * (k2[i] as number);
    runtime.derivative(tmp, t + half, t, k3);
    for (let i = 0; i < n; i++) tmp[i] = (state[i] as number) + h * (k3[i] as number);
    runtime.derivative(tmp, t + h, t, k4);
    for (let i = 0; i < n; i++) {
      const sum =
        (k1[i] as number) + 2 * (k2[i] as number) + 2 * (k3[i] as number) + (k4[i] as number);
      next[i] = (state[i] as number) + (h / 6) * sum;
    }
  }

  /** Publishes a prepared state as the next step. */
  commit(next: Float64Array): void {
    this.state.set(next);
    this.index++;
    this.refresh();
  }

  /** The first non-finite stock, if any. */
  nonFinite(): number | undefined {
    const i = this.state.findIndex((x) => !Number.isFinite(x));
    return i < 0 ? undefined : i;
  }
}
