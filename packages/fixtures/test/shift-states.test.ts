import { Project, type SimSnapshot } from "@unbuilt/contracts";
import { createSimulation } from "@unbuilt/engine";
import { planRun } from "@unbuilt/model";
import { describe, expect, it } from "vitest";
import { finiteBufferBlocking } from "../src/reference/blocking.ts";
import { shiftCalendar } from "../src/reference/resources.ts";
import type { ReferenceFixture } from "../src/types.ts";

/** Snapshot of a reference fixture's first replication at `ms`. */
function snapshotAt(fixture: ReferenceFixture, ms: number): SimSnapshot {
  const planned = planRun(Project.parse(fixture.project));
  if (!planned.ok) throw new Error(planned.issues.map((i) => i.message).join("\n"));
  const { horizon, warmup, seeds } = planned.plan.settings;
  const sim = createSimulation(planned.plan.engineModel, {
    seed: seeds[0] ?? 1,
    horizon,
    warmup,
  });
  sim.advanceTo(ms);
  return sim.snapshot();
}

const state = (s: SimSnapshot, id: string) => s.objects[id as keyof SimSnapshot["objects"]];

describe("station and queue states in snapshots", () => {
  it("reports an off-shift station as offShift and its queue as holding work, not blocked", () => {
    // Shift [0, 10) s of a 20 s cycle; parts arrive every second, so at 15 s the
    // machine is off shift and the buffer in front of it holds the parts arriving meanwhile.
    const s = snapshotAt(shiftCalendar, 15_000);
    expect(state(s, "proc")?.state).toBe("offShift");
    expect(state(s, "buf")?.occupancy).toBeGreaterThan(0);
    expect(state(s, "buf")?.state).toBe("busy");
  });

  it("reports a queue waiting on a busy station as holding work, not blocked", () => {
    const s = snapshotAt(shiftCalendar, 5_500);
    expect(state(s, "proc")?.state).toBe("busy");
    expect(state(s, "buf")?.state).toBe("busy");
  });

  it("still reports a station blocked by a full downstream buffer", () => {
    // A finishes its third part at 6 s; the one-place buffer is full until B takes from it at 7 s.
    const s = snapshotAt(finiteBufferBlocking, 6_500);
    expect(state(s, "buf")?.occupancy).toBe(1);
    expect(state(s, "a")?.state).toBe("blocked");
  });
});
