import { afterEach, describe, expect, it, vi } from "vitest";
// Loaded once here, outside any test's time budget: each boot below re-runs the store module, and
// without this the first one also transforms its whole import graph inside the test.
import "../src/state/ui-store.ts";

/** A saved workspace UI state, as zustand's persist middleware writes it. */
const saved = (keymap: string) =>
  JSON.stringify({ state: { keymap, themePreference: "dark", theme: "dark" }, version: 3 });

async function bootWith(item: string): Promise<string> {
  const store = new Map([["torvel.workspace.ui", item]]);
  const localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
  };
  // zustand's persist reads window.localStorage; the store's own panel cache reads the global.
  vi.stubGlobal("localStorage", localStorage);
  vi.stubGlobal("window", { localStorage });
  vi.resetModules();
  const { useUi } = await import("../src/state/ui-store.ts");
  return useUi.getState().keymap;
}

describe("saved keyboard profile", () => {
  afterEach(() => vi.unstubAllGlobals());

  // The profile once named after a commercial product is now "eclipse" (docs/CLEAN-ROOM.md).
  it("keeps a choice saved under the old profile id", async () => {
    expect(await bootWith(saved("anylogic"))).toBe("eclipse");
  });

  it("keeps the current ids and falls back to the default for unknown ones", async () => {
    expect(await bootWith(saved("eclipse"))).toBe("eclipse");
    expect(await bootWith(saved("torvel"))).toBe("torvel");
    expect(await bootWith(saved("emacs"))).toBe("torvel");
  });
});
