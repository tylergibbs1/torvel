import { describe, expect, it } from "vitest";
import { RUN_PHASE_KINDS } from "../src/state/run-phase.ts";
import {
  COLLAPSE_ORDER,
  IN_PLACE_AT_REST,
  runCluster,
  toolbarFit,
} from "../src/workspace/toolbar-layout.ts";

describe("toolbar collapse", () => {
  it("shows every in-place control at a wide toolbar", () => {
    expect(toolbarFit(1512).collapsed.size).toBe(0);
  });

  it("keeps the toolbar to about six controls at rest (docs/audits/density.md item 5)", () => {
    // Undo, redo, theme and the model clock live in the More menu, ⌘K and the dock strip.
    expect(IN_PLACE_AT_REST).toEqual(["scenario", "run", "search", "agent", "more"]);
    for (const moved of ["history", "theme", "clockLabel"])
      expect(COLLAPSE_ORDER.map((c) => c.item)).not.toContain(moved);
  });

  it("collapses in priority order as the toolbar narrows, never un-collapsing", () => {
    let previous = new Set<string>();
    for (let width = 1600; width >= 300; width -= 10) {
      const { collapsed } = toolbarFit(width);
      for (const item of previous) expect(collapsed.has(item as never)).toBe(true);
      previous = new Set(collapsed);
    }
    expect(previous.size).toBe(COLLAPSE_ORDER.length);
  });

  it("moves the agent chip and speed into the More menu at 200% zoom", () => {
    // 200% browser zoom on a 1512px window leaves a 756px toolbar.
    expect([...toolbarFit(756).collapsed]).toEqual(
      expect.arrayContaining(["searchLabel", "agent", "speed"]),
    );
    expect([...toolbarFit(1000).collapsed]).toEqual(["searchLabel"]);
  });
});

describe("toolbar run cluster per run phase (conformance-run-agent T3)", () => {
  it("shows Step, Stop and speed only while the run can still change", () => {
    const live = new Set(["starting", "running", "paused"]);
    for (const kind of RUN_PHASE_KINDS) {
      const phase =
        kind === "failed"
          ? ({ kind, failure: { reason: "engine", message: "" } } as const)
          : ({ kind } as const);
      expect(runCluster(phase).extras, kind).toBe(live.has(kind));
    }
  });

  it("labels the toggle Pause while running, Resume while paused and Run otherwise", () => {
    expect(runCluster({ kind: "running" }).toggle).toBe("pause");
    expect(runCluster({ kind: "paused" }).toggle).toBe("resume");
    expect(runCluster({ kind: "finished" }).toggle).toBe("run");
    expect(runCluster({ kind: "stopped" }).toggle).toBe("run");
    expect(runCluster({ kind: "idle" }).toggle).toBe("run");
  });
});
