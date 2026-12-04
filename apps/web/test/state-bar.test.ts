import { describe, expect, it } from "vitest";
import {
  SERVICE_ROW,
  serviceRowMinWidth,
  stateBarLayout,
  stateShares,
} from "../src/workspace/dock/state-bar.ts";

const zero = { busy: 0, idle: 0, blocked: 0, starved: 0, down: 0, setup: 0, offShift: 0 };

describe("service-state bar", () => {
  const shares = stateShares({ ...zero, busy: 0.32, blocked: 0.05, starved: 0.003, idle: 0.627 });

  // 78 px is what the 1280 layout gave the bar when 40 ticks with 2 px gaps drew nothing.
  it.each([24, 40, 78, 80, 120, 240, 480])("draws every state that has time at %i px", (width) => {
    const segments = stateBarLayout(shares, width);
    const drawn = segments.reduce((sum, s) => sum + s.width, 0);
    expect(drawn).toBeLessThanOrEqual(width);
    for (const s of segments) expect(s.width).toBeGreaterThanOrEqual(1);
    expect(segments.map((s) => s.state)).toEqual(["busy", "blocked", "starved"]);
    // Contiguous from the left: no gaps for a tick bar to vanish into.
    let x = 0;
    for (const s of segments) {
      expect(s.x).toBe(x);
      x += s.width;
    }
    const busy = segments[0]?.width ?? 0;
    expect(Math.abs(busy - 0.32 * width)).toBeLessThanOrEqual(Math.max(2, width * 0.02));
  });

  it("draws nothing for a block with no recorded time", () => {
    expect(stateBarLayout(stateShares(zero), 80)).toEqual([]);
  });

  // The dock's service column is 1.4 of 5.4 fractions of the dock from @4xl (56rem), and the
  // full dock width below that; its row must fit with the busy % unclipped.
  it.each([672, 896, 1000, 1240])("fits the service row in its column at a %i px dock", (dock) => {
    const column = dock >= 896 ? (dock * 1.4) / 5.4 : dock;
    expect(serviceRowMinWidth()).toBeLessThanOrEqual(column);
    expect(SERVICE_ROW.pctPx).toBeGreaterThanOrEqual(36);
  });
});
