import { describe, expect, it } from "vitest";
import { DEFAULT_SIZE, parsePlacement, resolvePlacement } from "../src/window-state.ts";

const laptop = { x: 0, y: 25, width: 1512, height: 920 };
const external = { x: 1512, y: 0, width: 2560, height: 1415 };

describe("window placement", () => {
  it("opens at the default size, centred on the primary display, the first time", () => {
    const p = resolvePlacement(null, [laptop], laptop);
    expect(p.maximized).toBe(false);
    expect(p.bounds).toEqual({
      x: (laptop.width - DEFAULT_SIZE.width) / 2,
      y: laptop.y + (laptop.height - DEFAULT_SIZE.height) / 2,
      ...DEFAULT_SIZE,
    });
  });

  it("restores saved bounds and maximized on the display they were on", () => {
    const bounds = { x: 1700, y: 100, width: 1600, height: 1000 };
    expect(resolvePlacement({ bounds, maximized: true }, [laptop, external], laptop)).toEqual({
      bounds,
      maximized: true,
    });
  });

  it("falls back to the primary display when the saved display is gone", () => {
    const bounds = { x: 1700, y: 100, width: 1600, height: 1000 };
    const p = resolvePlacement({ bounds, maximized: false }, [laptop], laptop);
    expect(p.bounds.x).toBeGreaterThanOrEqual(laptop.x);
    expect(p.bounds.x + p.bounds.width).toBeLessThanOrEqual(laptop.x + laptop.width);
    expect(p.bounds.width).toBe(DEFAULT_SIZE.width);
  });

  it("pulls a window that hangs off the edge fully onto its display, shrinking it if needed", () => {
    const p = resolvePlacement(
      { bounds: { x: 1300, y: -50, width: 2000, height: 1200 }, maximized: false },
      [laptop],
      laptop,
    );
    expect(p.bounds).toEqual({ x: 0, y: 25, width: 1512, height: 920 });
  });

  it("treats a sliver on screen as not visible", () => {
    const p = resolvePlacement(
      { bounds: { x: 1500, y: 100, width: 1000, height: 800 }, maximized: false },
      [laptop],
      laptop,
    );
    expect(p.bounds.width).toBe(DEFAULT_SIZE.width);
  });

  it("ignores malformed or hostile saved state", () => {
    expect(parsePlacement(null)).toBeNull();
    expect(parsePlacement("{not json")).toBeNull();
    expect(
      parsePlacement('{"bounds":{"x":0,"y":0,"width":-5,"height":10},"maximized":false}'),
    ).toBe(null);
    expect(
      parsePlacement('{"bounds":{"x":0,"y":0,"width":1e9,"height":10},"maximized":false}'),
    ).toBe(null);
    const ok = '{"bounds":{"x":10,"y":20,"width":1200,"height":800},"maximized":true}';
    expect(parsePlacement(ok)).toEqual({
      bounds: { x: 10, y: 20, width: 1200, height: 800 },
      maximized: true,
    });
  });
});
