/**
 * Trackpad and wheel on the 2D canvases (conformance-canvases row 35): two fingers pan, a pinch
 * (the browser reports it as a wheel with ctrlKey) or ⌘/Ctrl + wheel zooms, like desktop
 * modelling tools' scroll and Ctrl+wheel and every design tool's trackpad.
 */
import { describe, expect, it } from "vitest";
import { FLOW_WHEEL, wheelIntent } from "../src/workspace/canvas/wheel.ts";

const wheel = (over: Partial<Parameters<typeof wheelIntent>[0]>) =>
  wheelIntent({ deltaX: 0, deltaY: 0, deltaMode: 0, ctrlKey: false, metaKey: false, ...over });

describe("canvas wheel", () => {
  it("pans on a two-finger swipe, both axes, opposite the scroll delta", () => {
    expect(wheel({ deltaX: 30, deltaY: -10 })).toEqual({ kind: "pan", dx: -30, dy: 10 });
  });

  it("zooms on a pinch and on ⌘/Ctrl + wheel, in toward the fingers", () => {
    const pinch = wheel({ deltaY: -20, ctrlKey: true });
    const cmd = wheel({ deltaY: 20, metaKey: true });
    expect(pinch.kind).toBe("zoom");
    expect(cmd.kind).toBe("zoom");
    if (pinch.kind === "zoom" && cmd.kind === "zoom") {
      expect(pinch.factor).toBeGreaterThan(1);
      expect(cmd.factor).toBeLessThan(1);
    }
  });

  it("scales line-mode wheels (mouse notches on some systems) to pixels", () => {
    expect(wheel({ deltaY: 3, deltaMode: 1 })).toEqual({ kind: "pan", dx: 0, dy: -48 });
  });

  it("matches the flowchart's React Flow settings", () => {
    expect(FLOW_WHEEL).toMatchObject({ panOnScroll: true, zoomOnPinch: true, zoomOnScroll: false });
  });
});
