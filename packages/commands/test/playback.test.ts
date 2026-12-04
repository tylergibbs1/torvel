import { laneTotals, RunHistory, type SimSnapshot } from "@torvel/contracts";
import { describe, expect, it } from "vitest";
import type { AuditEntry, JobStatus } from "../src/index.ts";
import { AGENT, err, GUI, ok, session } from "./helpers.ts";

type Played = { snapshot: SimSnapshot; epoch: number };

async function playback(seed = 3) {
  const s = session();
  await ok(s, "sample.open", { name: "production-line" });
  const { jobId } = await ok<{ jobId: string }>(s, "simulation.start", {
    mode: "interactive",
    seed,
  });
  return { s, jobId };
}

describe("interactive playback: seek and history", () => {
  it("seeking back replays to exactly the state the first pass had", async () => {
    const { s, jobId } = await playback();
    const firstPass = new Map<number, SimSnapshot>();
    for (const t of [600_000, 1_800_000, 3_600_000, 7_200_000]) {
      firstPass.set(t, (await ok<Played>(s, "simulation.advance", { jobId, toMs: t })).snapshot);
    }
    const back = await ok<Played>(s, "simulation.advance", { jobId, toMs: 1_800_000 });
    expect(back.epoch).toBe(1);
    expect(back.snapshot).toEqual(firstPass.get(1_800_000));
    const again = await ok<Played>(s, "simulation.advance", { jobId, toMs: 3_600_000 });
    expect(again.snapshot).toEqual(firstPass.get(3_600_000));
    const early = await ok<Played>(s, "simulation.advance", { jobId, toMs: 600_000 });
    expect(early.snapshot).toEqual(firstPass.get(600_000));
    expect(early.epoch).toBe(2);
  });

  it("ends at the horizon as its own state: a seek back runs it again and cancel still closes it", async () => {
    // Regression: reaching the horizon made the job "completed", a terminal state, while seeks
    // still moved the playback. Its time froze at the horizon and cancel could not close it.
    // Then it stayed "running" with only snapshot.finished saying it had ended.
    const { s, jobId } = await playback();
    const end = await ok<Played & { job: JobStatus }>(s, "simulation.advance", {
      jobId,
      toMs: 10 ** 12,
    });
    expect(end.job.status).toBe("ended");
    const stepped = await ok<Played & { job: JobStatus }>(s, "simulation.step", { jobId });
    expect(stepped.job.status).toBe("ended");
    const back = await ok<Played & { job: JobStatus }>(s, "simulation.advance", {
      jobId,
      toMs: 600_000,
    });
    expect(back.job.timeMs).toBe(600_000);
    expect(back.job.status).toBe("running");
    expect((await ok<JobStatus>(s, "simulation.cancel", { jobId })).status).toBe("cancelled");
  });

  it("keeps the history recorded past the playhead and replays it identically", async () => {
    const { s, jobId } = await playback();
    await ok(s, "simulation.advance", { jobId, toMs: 7_200_000 });
    const before = RunHistory.parse(await ok(s, "simulation.history", { jobId }));
    expect(before.nowMs).toBe(7_200_000);
    await ok(s, "simulation.advance", { jobId, toMs: 1_000_000 });
    const behind = RunHistory.parse(await ok(s, "simulation.history", { jobId }));
    expect(behind).toEqual(before);
    await ok(s, "simulation.advance", { jobId, toMs: 7_200_000 });
    expect(await ok(s, "simulation.history", { jobId })).toEqual(before);
  });

  it("serves windows at a requested resolution to any reader", async () => {
    const { s, jobId } = await playback();
    await ok(s, "simulation.advance", { jobId, toMs: 8 * 3_600_000 });
    const full = RunHistory.parse(await ok(s, "simulation.history", { jobId }));
    const coarse = RunHistory.parse(
      await ok(s, "simulation.history", { jobId, maxSegments: 50 }, AGENT),
    );
    for (const [id, lane] of Object.entries(coarse.objects)) {
      expect(lane.t.length).toBeLessThanOrEqual(50);
      const exact = full.objects[id as keyof typeof full.objects];
      if (!exact) throw new Error(`missing ${id}`);
      const a = laneTotals(lane, coarse.toMs).stateMs;
      for (const [k, ms] of laneTotals(exact, full.toMs).stateMs.entries()) {
        expect(a[k]).toBeCloseTo(ms, 6);
      }
    }
    expect(full.warmupMs).toBeGreaterThanOrEqual(0);
    expect(full.horizonMs).toBeGreaterThan(full.nowMs);
    expect((await err(s, "simulation.history", { jobId, fromMs: 10, toMs: 5 })).code).toBe(
      "invalid_input",
    );
  });

  it("stamps audit entries with the playback's model time while one is open", async () => {
    const { s, jobId } = await playback();
    await ok(s, "simulation.advance", { jobId, toMs: 900_000 });
    await ok(s, "model.inspect", {}, AGENT);
    await ok(s, "simulation.cancel", { jobId }, GUI);
    await ok(s, "model.inspect", {}, AGENT);
    const { entries } = await ok<{ entries: AuditEntry[] }>(s, "audit.list", { limit: 10 });
    const inspects = entries.filter((e) => e.command === "model.inspect");
    expect(inspects.map((e) => e.simTimeMs)).toEqual([null, 900_000]);
  });
});
