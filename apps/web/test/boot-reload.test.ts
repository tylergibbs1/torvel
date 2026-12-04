import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BootScreen } from "../src/boot/BootScreen.tsx";
import { WorkspaceBoundary } from "../src/boot/WorkspaceBoundary.tsx";
import { type HotModule, reloadsPage } from "../src/lib/hot-policy.ts";

/**
 * The bug: an edit under src/data hot-swapped `source.ts` beneath a mounted workspace. React
 * Refresh boundaries accepted the update, so a second source (and connection) was made while
 * every component still held the first, and the window rendered nothing.
 */
describe("edits that would hot-swap window state reload the page", () => {
  const mod = (file: string, ...importers: HotModule[]): HotModule => ({
    file: `/repo/apps/web${file}`,
    importers: new Set(importers),
  });
  const app = mod("/src/App.tsx");
  const store = mod("/src/state/run-store.ts", app);
  const source = mod("/src/data/source.ts", store, mod("/src/boot/Boot.tsx"));
  const serverSource = mod(
    "/src/data/server/server-source.ts",
    mod("/src/data/server/select.ts", source),
  );
  const format = mod("/src/lib/format.ts", store, mod("/src/workspace/dock/Dock.tsx", app));

  it.each([
    ["the source", source],
    ["a module the source imports", serverSource],
    ["a store", store],
    ["a helper a store imports", format],
  ])("%s", (_, changed) => {
    expect(reloadsPage([changed])).toBe(true);
  });

  it("but a component alone stays hot", () => {
    expect(
      reloadsPage([mod("/src/workspace/dock/RunStatus.tsx", mod("/src/workspace/dock/Dock.tsx"))]),
    ).toBe(false);
  });

  it("Boot holds no module state of its own", () => {
    const text = readFileSync(new URL("../src/boot/Boot.tsx", import.meta.url), "utf8");
    expect(text).not.toMatch(/^let /m);
  });
});

describe("a workspace that throws while rendering", () => {
  it("blames the app, not the project, and offers a reload", () => {
    // Server rendering does not run boundaries, so check the fallback it renders directly.
    const fallback = WorkspaceBoundary.getDerivedStateFromError(new Error("App exploded"));
    const html = renderToString(
      createElement(BootScreen, {
        phase: {
          kind: "failed",
          failure: { kind: "app-failed", message: fallback.error.message },
        },
        address: "",
        actions: { retry: () => {}, openSample: () => {} },
      }),
    );
    expect(html).toContain('data-handle="boot:app-failed"');
    expect(html).toContain("App exploded");
    expect(html).toContain('data-handle="boot:retry"');
  });
});
