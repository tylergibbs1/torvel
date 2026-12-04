// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { SCENE_THEMES, TooltipProvider } from "@torvel/ui";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { OverlayLayout } from "../src/workspace/canvas/OverlayLayout.tsx";
import { AgentPlaybackCard } from "../src/workspace/dynamics/AgentPlaybackCard.tsx";
import { useAgentPlayback } from "../src/workspace/dynamics/agent-playback.ts";

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
afterEach(() => {
  cleanup();
  useAgentPlayback.getState().clear();
});

/**
 * Whether a click on `el` reaches it: the overlay band lets pointer events through to the canvas
 * below (`pointer-events-none`), so a control is clickable only when it or an element between it
 * and the band takes them back.
 */
function reachable(el: Element): boolean {
  for (let n: Element | null = el; n; n = n.parentElement) {
    if (n.classList.contains("pointer-events-auto")) return true;
    if (n.classList.contains("pointer-events-none")) return false;
  }
  return true;
}

describe("overlay controls", () => {
  it("takes clicks on the agent playback card instead of passing them to the canvas", () => {
    useAgentPlayback.getState().load(
      {
        log: {
          fromMs: 0,
          toMs: 1_000,
          sampleMs: 1_000,
          complete: true,
          frameMs: [0, 1_000],
          frameStart: [0, 1, 2],
          agent: [0, 0],
          xMm: [500, 500],
          yMm: [500, 500],
          lane: [0, 0],
        },
        states: ["person.S"],
        extent: { width: 1, height: 1 },
      },
      1,
      "day",
    );
    const { container } = render(
      <TooltipProvider>
        <OverlayLayout canvas="scene" overlays={<AgentPlaybackCard theme={SCENE_THEMES.dark} />} />
      </TooltipProvider>,
    );
    const controls = container.querySelectorAll(
      '[data-handle="dynamics:agents"] :is(button, input)',
    );
    expect(controls.length).toBeGreaterThanOrEqual(3);
    for (const control of controls)
      expect(reachable(control), control.getAttribute("aria-label") ?? "slider").toBe(true);
  });
});
