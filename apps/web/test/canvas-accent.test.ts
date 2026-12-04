/**
 * The accent means "selected", "being dragged" or "focused" on every canvas, never data. Every
 * canvas reaches it through `canvas/accent.ts` (SELECTION, GESTURE, FOCUS), so a new use has to
 * be one of those roles; a raw accent token anywhere else in the canvas code fails here.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "../src/workspace");
const CANVAS_DIRS = ["process", "layout", "three", "colour-by", "canvas"];
const ALLOWED = new Set(["canvas/accent.ts"]);

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(f) ? [p] : [];
  });

/** Code without comments, so prose may still name the accent. */
const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

describe("canvas accent", () => {
  it("is used only through canvas/accent.ts", () => {
    const offenders = CANVAS_DIRS.flatMap((d) => files(join(ROOT, d)))
      .filter((p) => !ALLOWED.has(relative(ROOT, p)))
      .flatMap((p) =>
        [
          ...code(readFileSync(p, "utf8")).matchAll(
            /--accent\b[\w-]*|\b(?:text|bg|border|ring|outline|fill|stroke)-accent\b[\w-]*/g,
          ),
        ].map((m) => `${relative(ROOT, p)}: ${m[0]}`),
      );
    expect(offenders).toEqual([]);
  });
});
