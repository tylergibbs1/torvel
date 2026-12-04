import { describe, expect, it } from "vitest";
import { moveLegacyKeys } from "../src/legacy-name.ts";

function memoryStorage(entries: Record<string, string>) {
  const map = new Map(Object.entries(entries));
  return {
    map,
    get length() {
      return map.size;
    },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
}

describe("settings saved before the rename to Torvel", () => {
  it("move to the new keys and the old keys are removed", () => {
    const s = memoryStorage({
      "unbuilt.panels": '{"left":240}',
      "unbuilt.workspace.ui": "{}",
      other: "x",
    });
    moveLegacyKeys(s);
    expect(Object.fromEntries(s.map)).toEqual({
      "torvel.panels": '{"left":240}',
      "torvel.workspace.ui": "{}",
      other: "x",
    });
  });

  it("never overwrite a value already saved under the new key", () => {
    const s = memoryStorage({ "unbuilt.panels": "old", "torvel.panels": "new" });
    moveLegacyKeys(s);
    expect(Object.fromEntries(s.map)).toEqual({ "torvel.panels": "new" });
  });
});
