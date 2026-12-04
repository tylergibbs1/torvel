import { describe, expect, it } from "vitest";
import { ok, session } from "./helpers.ts";

interface Run {
  driven: Record<string, number>;
  process: { completions: number };
  movement: {
    served: Record<string, number>;
    staff: Record<string, number>;
    delivered: Record<string, number>;
    sent: Record<string, number>;
    walkers: { in: number; out: number } | null;
    vehicles: { in: number; out: number } | null;
  } | null;
}

describe("hybrid.run with walkers and vehicles linked", () => {
  it("site entrance: trucks off the main road are the dock's arrivals and drive away", async () => {
    const s = session();
    await ok(s, "sample.open", { name: "site-entrance" });
    expect(await ok(s, "hybrid.validate", {})).toEqual({ ok: true, issues: [] });
    const { runs } = await ok<{ runs: Run[] }>(s, "hybrid.run", {});
    const r = runs[0] as Run;
    const delivered = r.movement?.delivered["site-in"] ?? 0;
    // About 5 trucks an hour turn in over 24 h.
    expect(delivered).toBeGreaterThan(80);
    expect(delivered).toBeLessThan(160);
    expect(r.driven).toEqual({ src_trucks: delivered });
    // Every truck that left the dock drove out; completions count only after the warm-up.
    expect(r.movement?.sent["outbound-trucks"]).toBeGreaterThanOrEqual(r.process.completions);
    expect(r.movement?.walkers).toBeNull();
  }, 30_000);

  it("shift change: the arriving shift becomes the assembly crew", async () => {
    const s = session();
    await ok(s, "sample.open", { name: "shift-change" });
    const { runs } = await ok<{ runs: Run[] }>(s, "hybrid.run", {});
    const r = runs[0] as Run;
    // Everyone on the arriving shift who reached the line counts as one unit of the crew.
    expect(r.movement?.staff.pool_crew).toBeGreaterThan(90);
    expect(r.movement?.walkers?.out).toBe(r.movement?.walkers?.in);
    expect(r.process.completions).toBeGreaterThan(0);
    // 24 h of 50 ms walker steps: about 3 s alone, longer beside the other suites.
  }, 30_000);

  it("refuses a link to something the layout does not draw", async () => {
    const s = session();
    await ok(s, "sample.open", { name: "site-entrance" });
    const check = await ok<{ ok: boolean; issues: { path: string }[] }>(s, "hybrid.validate", {
      model: { couplings: [{ kind: "vehicleArrivals", road: "east-out", source: "src_trucks" }] },
    });
    // east-out ends the through traffic's routes, so it is a road end; a walker link is not drawn.
    expect(check.ok).toBe(true);
    const bad = await ok<{ ok: boolean; issues: { path: string }[] }>(s, "hybrid.validate", {
      model: { couplings: [{ kind: "walkerStaff", walkers: "crowd", pool: "src_trucks" }] },
    });
    expect(bad.ok).toBe(false);
    expect(bad.issues.map((i) => i.path).sort()).toEqual(["couplings.0.pool", "pedestrians"]);
  });
});
