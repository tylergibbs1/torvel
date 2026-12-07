import { describe, expect, it } from "vitest";
import { Profile } from "../src/nodes/fleet/kinematics.ts";
import { Run } from "../src/nodes/rail/motion.ts";

const K = { speed: 10, acceleration: 0.5, deceleration: 1 };

describe("rail run from a standing start", () => {
  it.each([400, 150, 60, 1])("matches the fleet rest-to-rest profile over %s m", (d) => {
    const run = new Run(d, 0, K);
    const fleet = new Profile([{ kind: "drive", metres: d, cap: null }], K);
    expect(run.seconds).toBeCloseTo(fleet.seconds, 9);
    for (const f of [0.1, 0.5, 0.9])
      expect(run.secondsAt(d * f)).toBeCloseTo(fleet.secondsAt(d * f), 9);
  });
});

describe("rail run from speed", () => {
  it("brakes to rest exactly at the end, never beyond it", () => {
    // From 10 m/s with 50 m to go the train only brakes: 10 s.
    const run = new Run(50, 10, K);
    expect(run.seconds).toBeCloseTo(10, 9);
    expect(run.positionAt(run.seconds)).toBe(50);
    expect(run.speedAt(run.seconds)).toBe(0);
  });

  it("runs on from a braking speed: up to top speed, cruise, brake (rail-headway by hand)", () => {
    const run = new Run(401.889568, 1.944, K);
    expect(run.seconds).toBeCloseTo(51.6788704, 6);
  });

  it("positions and speeds agree with the times it reports", () => {
    const run = new Run(300, 4, K);
    for (const x of [10, 100, 200, 290]) {
      const s = run.secondsAt(x);
      expect(run.positionAt(s)).toBeCloseTo(x, 6);
      expect(run.speedAt(s)).toBeGreaterThan(0);
    }
  });
});
