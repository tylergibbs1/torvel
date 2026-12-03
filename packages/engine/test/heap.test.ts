import { describe, expect, it } from "vitest";
import { EventHeap, type HeapEvent, Pcg32 } from "../src/index.ts";

describe("EventHeap", () => {
  it("pops by (time, phase, seq)", () => {
    const rng = new Pcg32(0, 7, 0, 1);
    const heap = new EventHeap<HeapEvent>();
    const events: HeapEvent[] = [];
    for (let seq = 0; seq < 2000; seq++) {
      const e = { time: rng.nextU32() % 50, phase: rng.nextU32() % 4, seq, cancelled: false };
      events.push(e);
      heap.push(e);
    }
    const sorted = [...events].sort(
      (a, b) => a.time - b.time || a.phase - b.phase || a.seq - b.seq,
    );
    const popped: HeapEvent[] = [];
    for (let e = heap.pop(); e !== undefined; e = heap.pop()) popped.push(e);
    expect(popped).toEqual(sorted);
  });
});
