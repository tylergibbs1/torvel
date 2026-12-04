import { describe, expect, it } from "vitest";
import { readPalette } from "../src/workspace/timeline/paint.ts";

describe("timeline canvas palette", () => {
  // The conformance scanner cannot see canvas pixels, so the palette is where violet is kept out
  // of the lanes: DESIGN.md allows the accent for focus and selection only, never progress.
  it("reads the violet accent only as the selection tint, never for the playhead or data", () => {
    const read: string[] = [];
    const p = readPalette((token) => {
      read.push(token);
      return token;
    });
    expect(read).not.toContain("accent");
    expect(p.playhead).toBe("text");
    expect(Object.values(p).filter((v) => v === "accent-soft")).toEqual(["accent-soft"]);
  });
});
