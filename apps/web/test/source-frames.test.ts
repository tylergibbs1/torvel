import { afterEach, describe, expect, it, vi } from "vitest";
import { sampleDocument } from "../src/data/mock/sample-line.ts";
import { createMockSource } from "../src/data/source.ts";
import type { RunFrame } from "../src/data/types.ts";

afterEach(() => vi.unstubAllGlobals());

describe("mock source run frames", () => {
  it("share unchanged parts with the previous frame", () => {
    vi.stubGlobal("requestAnimationFrame", () => 0);
    vi.stubGlobal("cancelAnimationFrame", () => {});
    const source = createMockSource();
    const frames: RunFrame[] = [];
    source.subscribeRun((f) => {
      if (f) frames.push(f);
    });
    source.startRun(sampleDocument(), { scenario: "baseline", horizonSeconds: 3600, seed: 1 });
    source.pauseRun();
    source.setRunSpeed(10);
    const [paused, faster] = frames.slice(-2);
    expect(faster?.speed).toBe(10);
    expect(faster?.blocks).toBe(paused?.blocks);
    expect(faster?.entities).toBe(paused?.entities);
  });

  it("announce saves as the editor's own revisions", async () => {
    const source = createMockSource();
    const seen: number[] = [];
    source.subscribeRevision((c) => {
      if (c.own) seen.push(c.revision);
    });
    const { project, document } = await source.loadProject();
    const { revision } = await source.save(document, project.revision);
    expect(seen).toEqual([revision]);
  });
});
