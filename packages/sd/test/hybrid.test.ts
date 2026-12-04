import { EventHeap, type HeapEvent } from "@torvel/engine";
import { type DiscreteCalendar, HybridPhase, runHybrid, TICKS_PER_UNIT } from "@torvel/stepper";
import { describe, expect, it } from "vitest";
import { SdComponent, SdComponentError } from "../src/index.ts";
import { compiled } from "./models.ts";

interface Ev extends HeapEvent {
  readonly fire: () => void;
}

function calendar() {
  const heap = new EventHeap<Ev>();
  let seq = 0;
  return {
    at(time: number, phase: number, fire: () => void) {
      heap.push({ time, phase, seq: seq++, cancelled: false, fire });
    },
    nextTime: () => heap.peek()?.time,
    runInstant(t: number) {
      for (let e = heap.peek(); e !== undefined && e.time === t; e = heap.peek()) {
        heap.pop();
        e.fire();
      }
    },
  } satisfies DiscreteCalendar & Record<string, unknown>;
}

const DAY = TICKS_PER_UNIT.day;

/** A warehouse stock drained at 10 %/day (Euler, dt 1 day); DES trucks deliver into it. */
const warehouse = () =>
  compiled({
    time: { start: 0, stop: 4, dt: 1, units: "day" },
    stocks: [{ name: "Inventory", initial: 100, outflows: ["shipping"], units: "pallets" }],
    flows: [{ name: "shipping", equation: "Inventory * ship_fraction", units: "pallets/day" }],
    parameters: [{ name: "ship_fraction", value: 0.1, units: "1/day" }],
  });

describe("system dynamics inside a hybrid run", () => {
  it("lets discrete events read held values and jump stocks, as hand-calculated", () => {
    const sd = new SdComponent("warehouse", warehouse());
    const cal = calendar();
    const seen: number[] = [];
    // Day 1 (a boundary): the event sees the stock after the step: 100 − 10 = 90.
    cal.at(1 * DAY, HybridPhase.Arrival, () => seen.push(sd.get("Inventory")));
    // Day 1.5 (between): it sees 90 still, then a truck delivers 30 → 120.
    cal.at(1.5 * DAY, HybridPhase.Arrival, () => {
      seen.push(sd.get("inventory"));
      sd.addToStock("Inventory", 30);
    });
    // Day 2.5: halve the shipping fraction from day 3 on.
    cal.at(2.5 * DAY, HybridPhase.Dispatch, () => sd.setParameter("ship_fraction", 0.05));
    runHybrid({ start: 0, until: 4 * DAY, calendar: cal, components: [sd] });
    expect(seen).toEqual([90, 90]);
    // Day 2: 120 − 12 = 108. Day 3: 108 − 5.4 = 102.6. Day 4: 102.6 − 5.13 = 97.47.
    expect(sd.get("Inventory")).toBeCloseTo(97.47, 10);
    expect(sd.get("shipping")).toBeCloseTo(97.47 * 0.05, 10);
    expect(sd.time).toBe(4);
  });

  it("refuses a step that is not whole milliseconds and names that are not stocks", () => {
    const odd = compiled({
      time: { start: 0, stop: 1, dt: 1 / 3, units: "second" },
      stocks: [{ name: "x", initial: 1 }],
    });
    expect(() => new SdComponent("odd", odd)).toThrow(SdComponentError);
    const sd = new SdComponent("warehouse", warehouse());
    expect(() => sd.addToStock("shipping", 1)).toThrow("not a stock");
    expect(() => sd.setParameter("Inventory", 1)).toThrow("not a parameter");
  });
});
