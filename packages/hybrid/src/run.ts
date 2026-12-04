import { type AbmInstance, type AbmResult, type ReleaseHook, startAbm } from "@torvel/abm";
import { type ObjectId, type ReplicationResult, TorvelError } from "@torvel/contracts";
import {
  createCoupledSimulation,
  DetMath,
  EventHeap,
  type HeapEvent,
  roundHalfEven,
  substream,
} from "@torvel/engine";
import { SdComponent } from "@torvel/sd";
import {
  type ContinuousComponent,
  type DiscreteCalendar,
  HybridPhase,
  runHybrid,
  TICKS_PER_UNIT,
  timeUnitOf,
} from "@torvel/stepper";
import { type MovementResult, type MovementRuntime, startMovement } from "./movement.ts";
import type { PreparedHybrid } from "./prepare.ts";
import type { Coupling } from "./schema.ts";

/**
 * Runs a process model with its system dynamics and agent-based parts on one clock
 * (docs/hybrid-time.md). At each instant the engine's own events run first; then the
 * SD-driven arrivals due at that instant; then the agents' timers, messages and
 * conditions; and again while any part has work left at that instant.
 */

export interface HybridRunOptions {
  readonly seed: number;
  /** Ticks; equals the SD and agent models' stop time. */
  readonly horizon: number;
  readonly warmup?: number;
  /** Most SD sample times to report (evenly spaced steps, first and last kept). Default 121. */
  readonly points?: number;
  /** Report every agent's final state. */
  readonly agents?: boolean;
  /** Record the agents' positions and states at each sample (AbmResult.track). */
  readonly track?: boolean;
}

export interface HybridSdSeries {
  /** Model time of each sample. */
  readonly times: number[];
  readonly series: Record<string, number[]>;
  readonly final: Record<string, number>;
}

export interface HybridResult {
  readonly seed: number;
  readonly process: ReplicationResult;
  readonly sd: HybridSdSeries | null;
  readonly abm: AbmResult | null;
  /** Entities the coupling created, per driven source. */
  readonly driven: Record<string, number>;
  /** The walkers and vehicles joined to the process, when a coupling links them. */
  readonly movement: MovementResult | null;
}

/** Instants one moment may be revisited (process and agents waking each other) before it is a livelock. */
const MAX_ROUNDS = 1000;

interface Arrival extends HeapEvent {
  readonly source: ObjectId;
  /** Hears the new entity's id (a walker waiting for it). */
  readonly owned?: (entity: number) => void;
}

type ArrivalCoupling = Extract<Coupling, { kind: "arrivals" }>;
type MeasureCoupling = Extract<Coupling, { kind: "measure" }>;
type CapacityCoupling = Extract<Coupling, { kind: "capacity" }>;

const MAX_UNITS = 10_000;

/** Runs a prepared hybrid model once. */
export function runHybridModel(prepared: PreparedHybrid, options: HybridRunOptions): HybridResult {
  const { model, engine } = prepared;
  const { seed, horizon } = options;
  const driven: Record<string, number> = Object.fromEntries(
    prepared.drivenSources.map((s) => [s, 0]),
  );
  const owners = new Map<
    number,
    { agent: number; message: { complete?: string; scrap?: string } }
  >();
  let completions = 0;
  let abm: AbmInstance | null = null;
  let movement: MovementRuntime | null = null;

  const des = createCoupledSimulation(engine, {
    seed,
    horizon,
    ...(options.warmup === undefined ? {} : { warmup: options.warmup }),
    coupling: {
      drivenSources: prepared.drivenSources,
      resized: [
        ...model.couplings.flatMap((c) => (c.kind === "capacity" ? [c.object] : [])),
        ...prepared.movement.staff.values(),
      ],
      onLeave(sink, disposition, entities) {
        if (disposition === "complete") completions++;
        movement?.left(sink, entities);
        for (const id of entities) {
          const owner = owners.get(id);
          if (owner === undefined) continue;
          owners.delete(id);
          const message = owner.message[disposition];
          if (message !== undefined) abm?.send(owner.agent, message, des.now);
        }
      },
    },
  });

  const release: ReleaseHook = (agent, action) => {
    const id = des.inject(action.source);
    driven[action.source] = (driven[action.source] ?? 0) + 1;
    owners.set(id, {
      agent,
      message: {
        ...(action.onComplete === undefined ? {} : { complete: action.onComplete }),
        ...(action.onScrap === undefined ? {} : { scrap: action.onScrap }),
      },
    });
  };
  if (model.abm !== undefined) abm = startAbm(model.abm, seed, release, options.track ?? false);

  // Arrivals driven by SD variables (sampled one SD step ahead) and by walkers and vehicles.
  const arrivals = new EventHeap<Arrival>();
  let arrivalSeq = 0;
  const components: ContinuousComponent[] = [];
  const { movement: parts } = prepared;
  if (parts.pedestrians !== null || parts.traffic !== null) {
    movement = startMovement(parts, seed, {
      arrive(source, at, owned) {
        arrivals.push({
          time: at,
          phase: HybridPhase.Arrival,
          seq: arrivalSeq++,
          cancelled: false,
          source,
          ...(owned === undefined ? {} : { owned }),
        });
      },
      staff: (pool, units, at) => des.setCapacity(pool, Math.min(MAX_UNITS, units), at),
    });
    components.push(...movement.components);
  }
  let sdSeries: (() => HybridSdSeries) | null = null;

  if (prepared.sd !== null && model.sd !== undefined) {
    const sd = new SdComponent("sd", prepared.sd);
    const unit = timeUnitOf(model.sd.time.units);
    if (unit === undefined)
      throw new TorvelError(
        "internal",
        "prepareHybrid let through sd time units that are not a clock unit",
      );
    const tpu = TICKS_PER_UNIT[unit];
    const h = sd.stepTicks;
    const couplings = model.couplings;
    const driving = couplings.filter((c): c is ArrivalCoupling => c.kind === "arrivals");
    const measures = couplings.filter((c): c is MeasureCoupling => c.kind === "measure");
    const sizing = couplings.filter((c): c is CapacityCoupling => c.kind === "capacity");
    const streams = new Map(
      driving.map((c) => [c.source, substream(seed, c.source, "sd-arrivals")]),
    );
    let completionsAtStep = 0;

    const measure = () => {
      for (const c of measures) {
        let value: number;
        switch (c.measure.kind) {
          case "wip":
            value = des.occupancy();
            break;
          case "occupancy":
            value = des.occupancy(c.measure.object);
            break;
          case "completionRate":
            value = (completions - completionsAtStep) / (h / tpu);
            break;
        }
        sd.setParameter(c.parameter, value);
      }
      completionsAtStep = completions;
    };
    /** Capacities from the SD values at boundary t, applied in the instant's shift phase. */
    const resize = (t: number) => {
      for (const c of sizing) {
        const value = sd.get(c.units);
        if (!Number.isFinite(value)) {
          throw new TorvelError(
            "invalid_input",
            `the capacity ${c.units} is not a number at time ${t / tpu}`,
          );
        }
        des.setCapacity(c.object, Math.min(MAX_UNITS, Math.max(1, roundHalfEven(value))), t);
      }
    };
    /** Poisson arrivals over [t, t + h) at the rate held from t (exact for a held rate). */
    const schedule = (t: number) => {
      for (const c of driving) {
        const rate = sd.get(c.rate);
        if (!Number.isFinite(rate)) {
          throw new TorvelError(
            "invalid_input",
            `the arrival rate ${c.rate} is not a number at time ${t / tpu}`,
          );
        }
        if (rate <= 0) continue;
        const perTick = rate / tpu;
        const rng = streams.get(c.source);
        if (rng === undefined) continue;
        let u = t;
        for (;;) {
          u += -DetMath.log(rng.nextOpen01()) / perTick;
          const tick = roundHalfEven(u);
          if (u >= t + h || tick >= t + h) break;
          arrivals.push({
            time: tick,
            phase: HybridPhase.Arrival,
            seq: arrivalSeq++,
            cancelled: false,
            source: c.source,
          });
        }
      }
    };

    const names = [
      ...model.sd.stocks,
      ...model.sd.flows,
      ...model.sd.auxes,
      ...model.sd.parameters,
    ].map((v) => v.name);
    const points = Math.max(2, options.points ?? 121);
    const steps = horizon / h;
    const stride = Math.max(1, Math.ceil(steps / (points - 1)));
    const times: number[] = [];
    const columns = names.map(() => [] as number[]);
    let k = 0;
    const record = () => {
      if (k % stride !== 0 && k !== steps) return;
      times.push(sd.time);
      names.forEach((name, i) => {
        columns[i]?.push(sd.get(name));
      });
    };

    measure();
    record();
    resize(0);
    schedule(0);
    components.push({
      id: "sd",
      stepTicks: h,
      prepare: (to) => sd.prepare(to),
      commit() {
        sd.commit();
        k++;
        measure();
        record();
        const t = k * h;
        if (t < horizon) {
          resize(t);
          schedule(t);
        }
      },
    });
    sdSeries = () => ({
      times,
      series: Object.fromEntries(names.map((n, i) => [n, columns[i] ?? []])),
      final: Object.fromEntries(names.map((n, i) => [n, columns[i]?.at(-1) ?? 0])),
    });
  }
  if (abm !== null) components.push(abm.sampler);

  const calendar: DiscreteCalendar = {
    nextTime() {
      let t = des.nextEventTime();
      for (const other of [arrivals.peek()?.time, abm?.calendar.nextTime()]) {
        if (other !== undefined && (t === undefined || other < t)) t = other;
      }
      return t;
    },
    runInstant(t) {
      for (let round = 0; ; round++) {
        des.runThrough(t);
        for (let a = arrivals.peek(); a !== undefined && a.time === t; a = arrivals.peek()) {
          arrivals.pop();
          const entity = des.inject(a.source);
          a.owned?.(entity);
          driven[a.source] = (driven[a.source] ?? 0) + 1;
        }
        des.runThrough(t);
        abm?.calendar.runInstant(t);
        if (des.nextEventTime() !== t && abm?.calendar.nextTime() !== t) return;
        if (round >= MAX_ROUNDS) {
          throw new TorvelError(
            "livelock",
            `the process and the agents kept waking each other at tick ${t} (${MAX_ROUNDS} rounds)`,
          );
        }
      }
    },
  };

  runHybrid({ start: 0, until: horizon, calendar, components });
  des.advanceTo(horizon);
  return {
    seed,
    process: des.results("completed"),
    sd: sdSeries?.() ?? null,
    abm: abm?.finish(options.agents ?? false) ?? null,
    driven,
    movement: movement?.result() ?? null,
  };
}
