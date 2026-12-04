import { describe, expect, it } from "vitest";
import {
  createBlockMemory,
  type FlagStorage,
  showsStartCard,
} from "../src/workspace/process/start-card.ts";

const memoryStorage = (): FlagStorage => {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) };
};

describe("empty-model start card", () => {
  it("shows for an empty model that never had a block", () => {
    const mem = createBlockMemory(memoryStorage);
    expect(showsStartCard(0, mem.hasHadBlocks("a"))).toBe(true);
  });

  it("does not come back after the last block is deleted, and remembers per project", () => {
    const storage = memoryStorage();
    const mem = createBlockMemory(() => storage);
    mem.markHadBlocks("a");
    expect(showsStartCard(0, mem.hasHadBlocks("a"))).toBe(false);
    expect(showsStartCard(0, mem.hasHadBlocks("b"))).toBe(true);
    // A fresh session reading the same storage remembers it too.
    expect(createBlockMemory(() => storage).hasHadBlocks("a")).toBe(true);
  });

  it("hides while the model has blocks", () => {
    expect(showsStartCard(3, false)).toBe(false);
  });

  it("treats storage that throws as never having had blocks", () => {
    const broken = createBlockMemory(() => {
      throw new Error("blocked");
    });
    expect(broken.hasHadBlocks("a")).toBe(false);
    expect(() => broken.markHadBlocks("a")).not.toThrow();
  });
});
