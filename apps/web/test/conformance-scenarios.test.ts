import { describe, expect, it } from "vitest";
import {
  DIALOG,
  KIT_FIXTURES_SCANNED,
  SCENARIOS,
  STATES,
  SURFACES,
} from "../scripts/conformance/scenarios.ts";
import { KIT_FIXTURE_IDS } from "../src/kit/states/fixtures.tsx";

describe("conformance state catalogue", () => {
  it("scans every kit fixture, so a new specimen cannot skip the design check", () => {
    expect([...KIT_FIXTURES_SCANNED].sort()).toEqual([...KIT_FIXTURE_IDS].sort());
  });

  it("gives every scenario a unique id", () => {
    const ids = SCENARIOS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("reaches every listed surface and state at least once", () => {
    expect(new Set(SCENARIOS.map((s) => s.surface))).toEqual(new Set(SURFACES));
    expect(new Set(SCENARIOS.map((s) => s.state))).toEqual(new Set(STATES));
  });

  it("checks the narrow window for at least the idle, running, selected and results layouts", () => {
    const narrow = SCENARIOS.filter((s) => s.layout).map((s) => s.id);
    expect(narrow).toEqual(
      expect.arrayContaining(["app.idle", "app.running", "app.selected-source", "app.results"]),
    );
  });

  it("checks every dialog fits a 1024×640 window, title to footer", () => {
    const dialogs = SCENARIOS.filter(
      (s) =>
        s.surface === "Dialogs" || s.id === "kit.dialog.open" || s.id === "app.command-palette",
    );
    expect(dialogs.length).toBeGreaterThanOrEqual(4);
    for (const s of dialogs) {
      expect(s.layout, s.id).toBe(true);
      expect(s.checks, s.id).toContainEqual({ kind: "fitsViewport", target: DIALOG });
    }
  });

  it("checks Run keeps its place idle, running, paused and stopped", () => {
    const run = SCENARIOS.filter((s) =>
      s.checks?.some((c) => c.kind === "sameLeft" && c.group === "run-button"),
    ).map((s) => s.id);
    expect(run).toEqual(
      expect.arrayContaining(["app.idle", "app.running", "app.paused", "app.stopped"]),
    );
  });
});
