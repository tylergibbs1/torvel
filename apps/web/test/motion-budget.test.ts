import { activeStays, MotionIndex, type MotionLog, MotionStore } from "@torvel/contracts";
import { describe, expect, it } from "vitest";
import { sampleDocument } from "../src/data/mock/sample-line.ts";
import { holders, placeAt, poses } from "../src/workspace/three/motion/place.ts";

/**
 * The per-frame CPU budget for placing entities: 10 000 parts in the system (queued, being
 * processed), 100 000 stays in the log. Placing must leave most of a 16.7 ms frame to the GPU.
 */
function bigLog(parts: number, stays: number): MotionLog {
  const objects = ["queue_buffer", "proc_cutting", "proc_assembly"];
  const log: MotionLog = {
    fromMs: 0,
    toMs: stays * 100,
    nowMs: stays * 100,
    complete: true,
    objects: objects as MotionLog["objects"],
    id: [],
    entity: [],
    object: [],
    inMs: [],
    doneMs: [],
    outMs: [],
  };
  for (let s = 0; s < stays; s++) {
    const open = s >= stays - parts;
    log.id.push(s);
    log.entity.push(s);
    log.object.push(s % 3);
    log.inMs.push(s * 100);
    log.doneMs.push(-1);
    log.outMs.push(open ? -1 : s * 100 + 50);
  }
  return log;
}

describe("placement budget", () => {
  it("places 10 000 entities well inside a frame", () => {
    const store = new MotionStore();
    store.merge(bigLog(10_000, 100_000));
    const index = new MotionIndex(store);
    const hold = holders(sampleDocument(), store.objects, new Map());
    const active = activeStays(32_768);
    const out = poses(32_768);
    const now = store.nowMs;
    placeAt(index, hold, now, active, out); // warm up
    const runs = 30;
    const t1 = performance.now();
    for (let i = 0; i < runs; i++) placeAt(index, hold, now - i, active, out);
    const perFrame = (performance.now() - t1) / runs;
    expect(out.count).toBe(10_000);
    expect(perFrame).toBeLessThan(8);
  });
});
