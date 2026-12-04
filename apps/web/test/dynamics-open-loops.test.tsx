// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { loadSample } from "@torvel/fixtures";
import { TooltipProvider } from "@torvel/ui";
import { afterEach, describe, expect, it } from "vitest";
import { sampleProject } from "../src/data/mock/sample-line.ts";
import { filesToDocument } from "../src/data/server/mapping/to-document.ts";
import { createModelStore, ModelStoreProvider } from "../src/state/model-store.ts";
import { useDynamics } from "../src/workspace/dynamics/store.ts";
import { TimePlots } from "../src/workspace/dynamics/TimePlots.tsx";

afterEach(() => {
  cleanup();
  useDynamics.setState({ run: { kind: "idle" } });
});

const line = loadSample("production-line");

function show(warnings: unknown[]) {
  useDynamics.setState({
    run: {
      kind: "done",
      view: { runs: [{ warnings }], first: { sd: null, abm: null } } as never,
    },
  });
  const store = createModelStore({ project: sampleProject, document: filesToDocument(line) });
  render(
    <ModelStoreProvider store={store}>
      <TooltipProvider>
        <TimePlots doc={line.dynamics} />
      </TooltipProvider>
    </ModelStoreProvider>,
  );
}

describe("a run that ended with a loop the dynamics kept open", () => {
  it("says which loop, from when, and what the dynamics could resize, by name", () => {
    show([
      {
        kind: "openLoop",
        loop: ["proc_cutting", "q_raw"],
        blockedFromSeconds: 240,
        resizable: ["proc_cutting"],
        message: "for agents",
      },
    ]);
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("A loop stayed blocked to the end");
    expect(alert.textContent).toContain(
      "Cutting → Raw stock → Cutting was blocked from 4.0 min to the end of the run.",
    );
    expect(alert.textContent).toContain("because the dynamics can resize Cutting;");
  });

  it("shows nothing extra for a run without warnings", () => {
    show([]);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
