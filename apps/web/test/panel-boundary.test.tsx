import { readFileSync } from "node:fs";
import { isValidElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PanelBoundary, PanelError } from "../src/workspace/PanelBoundary.tsx";

// Server rendering does not run error boundaries, so the boundary's lifecycle is driven directly.
describe("PanelBoundary", () => {
  const boundary = (resetKey: unknown) =>
    new PanelBoundary({ name: "results", resetKey, children: "ok" });

  it("shows the panel error with a retry action instead of the children after a throw", () => {
    const b = boundary(1);
    b.state = { ...b.state, ...PanelBoundary.getDerivedStateFromError(new Error("boom")) };
    const out = b.render();
    expect(isValidElement(out) && out.type).toBe(PanelError);
    const html = renderToStaticMarkup(
      <PanelError name="results" error={new Error("boom")} onRetry={() => {}} />,
    );
    expect(html).toContain('data-handle="panel:retry:results"');
    expect(html).toContain("boom");
  });

  it("clears a caught error when its reset key changes", () => {
    const error = new Error("boom");
    expect(
      PanelBoundary.getDerivedStateFromProps(
        { name: "x", resetKey: 2, children: null },
        { error, resetKey: 1 },
      ),
    ).toEqual({ error: null, resetKey: 2 });
    expect(
      PanelBoundary.getDerivedStateFromProps(
        { name: "x", resetKey: 1, children: null },
        { error, resetKey: 1 },
      ),
    ).toBeNull();
  });
});

describe("workspace tabs", () => {
  it.each(["src/workspace/Center.tsx", "src/workspace/dock/Dock.tsx"])(
    "wrap every TabPanel body in a PanelBoundary (%s)",
    (file) => {
      const lines = readFileSync(new URL(`../${file}`, import.meta.url), "utf8").split("\n");
      const panels = lines.flatMap((line, i) => (line.includes("<TabPanel ") ? [i] : []));
      expect(panels.length).toBeGreaterThan(0);
      for (const i of panels) expect(lines[i + 1], `${file}:${i + 2}`).toContain("<PanelBoundary");
    },
  );
});
