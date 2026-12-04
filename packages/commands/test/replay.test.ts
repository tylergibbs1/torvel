import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { MotionLog } from "@torvel/contracts";
import type { ReplayData } from "@torvel/replay";
import { describe, expect, it } from "vitest";
import { policy } from "../src/index.ts";
import { AGENT, err, ok, session } from "./helpers.ts";

const HOUR = 3_600_000;

/** The data a replay file carries, read back the way the player reads it. */
function replayData(html: string): ReplayData {
  const json = /<script type="application\/json" id="replay-data">(.*?)<\/script>/s.exec(html)?.[1];
  if (json === undefined) throw new Error("no replay data in the file");
  return JSON.parse(json) as ReplayData;
}

async function finishedRun() {
  const dir = mkdtempSync(join(tmpdir(), "torvel-replay-"));
  const s = session({ agentPolicy: policy(["write", "run", "export"]), fileRoots: [dir] });
  await ok(s, "sample.open", { name: "production-line" });
  const { runId } = await ok<{ runId: string }>(s, "simulation.start", {
    replications: 2,
    seed: 7,
    horizon: { value: 4, unit: "h" },
    warmup: { value: 0, unit: "s" },
    wait: true,
  });
  return { s, runId, dir };
}

describe("replay.export", () => {
  it("writes one offline HTML file holding exactly the run's motion for that seed", async () => {
    const { s, runId, dir } = await finishedRun();
    const path = join(dir, "replay.html");
    const out = await ok<{ stays: number; unplaced: string[]; complete: boolean }>(
      s,
      "replay.export",
      { runId, replication: 1, path },
      AGENT,
    );
    expect(out).toMatchObject({ complete: true, unplaced: [] });
    const html = readFileSync(path, "utf8");
    // Self-contained: nothing is fetched when the file opens.
    expect(html).not.toMatch(/\b(src|href)=["']?(https?:)?\/\//);
    expect(html).not.toMatch(/@import|url\(/);
    const data = replayData(html);
    expect(data.stays.inMs).toHaveLength(out.stays);
    expect(data.objects.every((o) => o.placement !== null)).toBe(true);

    // Replication 1 ran with seed 8: an interactive playback with that seed moved the same way.
    const { jobId } = await ok<{ jobId: string }>(s, "simulation.start", {
      mode: "interactive",
      seed: 8,
      horizon: { value: 4, unit: "h" },
      warmup: { value: 0, unit: "s" },
    });
    await ok(s, "simulation.advance", { jobId, toMs: 4 * HOUR });
    const motion = await ok<MotionLog>(s, "simulation.motion", { jobId });
    expect(data.stays.inMs).toEqual(motion.inMs);
    expect(data.stays.outMs).toEqual(motion.outMs);
    expect(data.stays.object.map((o) => data.objects[o]?.id)).toEqual(
      motion.object.map((o) => motion.objects[o]),
    );

    // The same export twice is the same file.
    const again = join(dir, "again.html");
    await ok(s, "replay.export", { runId, replication: 1, path: again });
    expect(readFileSync(again, "utf8")).toBe(html);
  });

  it("narrows to a window and refuses a run the model no longer matches", async () => {
    const { s, runId, dir } = await finishedRun();
    const window = await ok<{ fromMs: number; toMs: number; stays: number }>(s, "replay.export", {
      runId,
      fromMs: HOUR,
      toMs: HOUR + 600_000,
      path: join(dir, "window.html"),
    });
    const whole = await ok<{ stays: number }>(s, "replay.export", {
      runId,
      path: join(dir, "whole.html"),
    });
    expect(window).toMatchObject({ fromMs: HOUR, toMs: HOUR + 600_000 });
    expect(window.stays).toBeLessThan(whole.stays);
    expect(
      (await err(s, "replay.export", { runId, replication: 2, path: join(dir, "x.html") })).code,
    ).toBe("invalid_input");
    await ok(s, "model.apply", {
      expectedRevision: s.revision,
      ops: [{ op: "set_parameter", objectId: "proc_assembly", path: ["capacity"], value: 3 }],
    });
    expect((await err(s, "replay.export", { runId, path: join(dir, "stale.html") })).code).toBe(
      "conflict",
    );
  });
});
