import { EventHeap, type HeapEvent, Phase } from "@torvel/engine";
import { describe, expect, it } from "vitest";
import {
  type ContinuousComponent,
  type DiscreteCalendar,
  HybridError,
  HybridPhase,
  runHybrid,
  TICKS_PER_UNIT,
  timeUnitOf,
} from "../src/index.ts";

interface Ev extends HeapEvent {
  readonly fire: () => void;
}

/** A minimal calendar on the engine's own heap, logging what ran. */
function calendar(log: string[]) {
  const heap = new EventHeap<Ev>();
  let seq = 0;
  const cal = {
    at(time: number, phase: number, label: string, then?: () => void) {
      heap.push({
        time,
        phase,
        seq: seq++,
        cancelled: false,
        fire: () => {
          log.push(`${time}:${label}`);
          then?.();
        },
      });
    },
    nextTime: () => heap.peek()?.time,
    runInstant(t: number) {
      for (let e = heap.peek(); e !== undefined && e.time === t; e = heap.peek()) {
        heap.pop();
        e.fire();
      }
      log.push(`${t}:conditions`);
    },
  } satisfies DiscreteCalendar & Record<string, unknown>;
  return cal;
}

/** dx/dt = -x/10 per tick, Euler, step `h`; logs its commits. */
function decay(id: string, h: number, log: string[]) {
  let x = 100;
  let next = x;
  const part: ContinuousComponent & { value: () => number; add: (d: number) => void } = {
    id,
    stepTicks: h,
    prepare: () => {
      next = x - (h * x) / 10;
    },
    commit: () => {
      x = next;
      log.push(`step ${id}`);
    },
    value: () => x,
    add: (d) => {
      x += d;
    },
  };
  return part;
}

describe("hybrid time advance", () => {
  it("mirrors the engine's DES phases and places steps first and agents after", () => {
    expect(HybridPhase.Departure).toBe(Phase.Departure);
    expect(HybridPhase.Failure).toBe(Phase.Failure);
    expect(HybridPhase.Arrival).toBe(Phase.Arrival);
    expect(HybridPhase.Dispatch).toBe(Phase.Dispatch);
    expect(HybridPhase.Step).toBeLessThan(Phase.Departure);
    expect(HybridPhase.AgentTimer).toBeGreaterThan(Phase.Dispatch);
    expect(HybridPhase.AgentMessage).toBeGreaterThan(HybridPhase.AgentTimer);
  });

  it("steps before the events of the same instant, and events between steps see the last step", () => {
    const log: string[] = [];
    const cal = calendar(log);
    const part = decay("sd", 2, log);
    const seen: number[] = [];
    // An event at a boundary sees the state at that boundary; one between sees the last one.
    cal.at(2, HybridPhase.Arrival, "on boundary", () => seen.push(part.value()));
    cal.at(3, HybridPhase.Arrival, "between", () => seen.push(part.value()));
    cal.at(2, HybridPhase.Departure, "departure first");
    const stats = runHybrid({ start: 0, until: 4, calendar: cal, components: [part] });
    expect(log).toEqual([
      "0:conditions",
      "step sd",
      "2:departure first",
      "2:on boundary",
      "2:conditions",
      "3:between",
      "3:conditions",
      "step sd",
    ]);
    // 100 → 80 after one Euler step of 2 ticks (x − 2·x/10).
    expect(seen).toEqual([80, 80]);
    expect(stats).toEqual({ instants: 3, steps: 2 });
    expect(part.value()).toBe(64);
  });

  it("applies a discrete jump to a stock from the next step on", () => {
    const log: string[] = [];
    const cal = calendar(log);
    const part = decay("sd", 2, log);
    cal.at(1, HybridPhase.Arrival, "shipment", () => part.add(20));
    runHybrid({ start: 0, until: 2, calendar: cal, components: [part] });
    // The jump lands on the held state and the step to t = 2 integrates from it
    // (as if it happened at the last boundary): x = 100 + 20 = 120, then 120 − 2·120/10 = 96.
    expect(part.value()).toBe(96);
  });

  it("commits due parts only after all have prepared, in id order", () => {
    const log: string[] = [];
    const b = decay("b", 1, log);
    const a = decay("a", 2, log);
    runHybrid({ start: 0, until: 4, components: [b, a] });
    expect(log).toEqual(["step b", "step a", "step b", "step b", "step a", "step b"]);
  });

  it("runs no events at the horizon but does take the last step", () => {
    const log: string[] = [];
    const cal = calendar(log);
    cal.at(4, HybridPhase.Arrival, "too late");
    runHybrid({ start: 0, until: 4, calendar: cal, components: [decay("sd", 4, log)] });
    expect(log).toEqual(["0:conditions", "step sd"]);
  });

  it("refuses a step that does not divide the run, or a fractional tick", () => {
    expect(() => runHybrid({ start: 0, until: 5, components: [decay("x", 2, [])] })).toThrow(
      HybridError,
    );
    expect(() => runHybrid({ start: 0, until: 4, components: [decay("x", 0.5, [])] })).toThrow(
      HybridError,
    );
    expect(() => runHybrid({ start: 0.5, until: 4 })).toThrow(HybridError);
  });

  it("names time units as whole numbers of 1 ms ticks", () => {
    for (const ticks of Object.values(TICKS_PER_UNIT)) expect(Number.isInteger(ticks)).toBe(true);
    expect(TICKS_PER_UNIT.month * 12).toBe(TICKS_PER_UNIT.year);
    expect(timeUnitOf("Days")).toBe("day");
    expect(timeUnitOf("yr")).toBe("year");
    expect(timeUnitOf("fortnight")).toBeUndefined();
  });
});
