import {
  activeStays,
  MotionIndex,
  MotionLog,
  MotionStore,
  type SimSnapshot,
} from "@torvel/contracts";
import { describe, expect, it } from "vitest";
import { ok, session } from "./helpers.ts";

type Played = { snapshot: SimSnapshot; epoch: number };

async function playback(sample = "production-line", seed = 3) {
  const s = session();
  await ok(s, "sample.open", { name: sample });
  const { jobId } = await ok<{ jobId: string }>(s, "simulation.start", {
    mode: "interactive",
    seed,
  });
  return { s, jobId };
}

/** Entity → object at `t`, from the motion log alone. */
function placesAt(index: MotionIndex, t: number): Map<number, string> {
  const out = activeStays(4096);
  index.at(t, out);
  const store = index.store;
  const places = new Map<number, string>();
  for (let i = 0; i < out.count; i++) {
    const s = out.stay[i] as number;
    places.set(store.entity[s] as number, store.objects[store.object[s] as number] as string);
  }
  return places;
}

function snapshotPlaces(snapshot: SimSnapshot): Map<number, string> {
  return new Map(snapshot.entities.map((e) => [e.id, e.objectId as string]));
}

const HOUR = 3_600_000;
/** Times on and off event instants, including the warm-up boundary and the run's start. */
const PROBES = [1, 59_999, 60_000, 360_001, 1_234_567, HOUR, 2 * HOUR + 17, 3.5 * HOUR];

describe("simulation.motion: where every entity was", () => {
  for (const sample of ["production-line", "warehouse"]) {
    it(`${sample}: positions at any time equal the engine's own snapshot there`, async () => {
      const { s, jobId } = await playback(sample);
      await ok(s, "simulation.advance", { jobId, toMs: 4 * HOUR });
      const store = new MotionStore();
      store.merge(MotionLog.parse(await ok(s, "simulation.motion", { jobId })));
      expect(store.complete).toBe(true);
      const index = new MotionIndex(store);
      // Seek back to each probe: the replayed snapshot is the ground truth.
      for (const t of PROBES) {
        const played = await ok<Played>(s, "simulation.advance", { jobId, toMs: t });
        expect(placesAt(index, t), `t=${t}`).toEqual(snapshotPlaces(played.snapshot));
        if (t >= HOUR) expect(played.snapshot.entities.length).toBeGreaterThan(0);
      }
    });
  }

  it("windows read while the run advances merge to the same log as one read", async () => {
    const { s, jobId } = await playback();
    const merged = new MotionStore();
    let from = 0;
    for (let t = 600_000; t <= 2 * HOUR; t += 600_000) {
      await ok(s, "simulation.advance", { jobId, toMs: t });
      const log = MotionLog.parse(await ok(s, "simulation.motion", { jobId, fromMs: from }));
      merged.merge(log);
      from = log.toMs;
    }
    const whole = new MotionStore();
    whole.merge(MotionLog.parse(await ok(s, "simulation.motion", { jobId })));
    const a = new MotionIndex(merged);
    const b = new MotionIndex(whole);
    for (let t = 0; t <= 2 * HOUR; t += 97_331) expect(placesAt(a, t)).toEqual(placesAt(b, t));
  });

  it("is the same after a seek back and replay", async () => {
    const { s, jobId } = await playback();
    await ok(s, "simulation.advance", { jobId, toMs: 2 * HOUR });
    const before = await ok(s, "simulation.motion", { jobId });
    await ok(s, "simulation.advance", { jobId, toMs: 600_000 });
    expect(await ok(s, "simulation.motion", { jobId })).toEqual(before);
    await ok(s, "simulation.advance", { jobId, toMs: 2 * HOUR });
    expect(await ok(s, "simulation.motion", { jobId })).toEqual(before);
  });
});
