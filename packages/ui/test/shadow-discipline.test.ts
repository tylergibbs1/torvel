import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { floatingSurface } from "../src/floating.ts";
import { renderTokensCss, shadows } from "../src/tokens.ts";

const repo = join(import.meta.dirname, "..", "..", "..");

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (name === "node_modules" || name === "dist") return [];
    if (statSync(p).isDirectory()) return sources(p);
    return /\.(ts|tsx)$/.test(name) ? [p] : [];
  });
}

/** An arbitrary Tailwind shadow such as `shadow-[0_8px_22px_...]` or `dark:shadow-[...]`. */
const ARBITRARY_SHADOW = /(?<![\w-])(?:[\w-]+:)*(?:inset-)?shadow-\[/;

describe("shadows come from tokens", () => {
  it("floating chrome uses the float shadow token", () => {
    expect(floatingSurface).toContain("shadow-float");
    expect(floatingSurface).not.toMatch(ARBITRARY_SHADOW);
  });

  it("emits a float shadow for both themes", () => {
    const css = renderTokensCss();
    expect(shadows.dark.float).not.toBe(shadows.light.float);
    expect(css.match(/--float-shadow:/g)).toHaveLength(2);
  });

  it("removes Tailwind's default type and shadow scales, so text-sm or shadow-lg compiles to nothing", () => {
    const theme = /@theme \{\n([\s\S]*?)\n\}/.exec(renderTokensCss())?.[1] ?? "";
    expect(theme.split("\n").slice(0, 2)).toEqual([
      "  --text-*: initial;",
      "  --shadow-*: initial;",
    ]);
  });

  it("has no hand-written arbitrary shadow anywhere in the kit or the apps", () => {
    const roots = ["packages/ui/src", "apps/web/src", "apps/desktop/src"].map((r) => join(repo, r));
    const offenders = roots
      .flatMap((r) => {
        try {
          return sources(r);
        } catch {
          return [];
        }
      })
      .filter((f) => !f.endsWith("tokens.ts"))
      .flatMap((f) =>
        readFileSync(f, "utf8")
          .split("\n")
          .flatMap((line, i) =>
            ARBITRARY_SHADOW.test(line) ? [`${relative(repo, f)}:${i + 1}`] : [],
          ),
      );
    expect(offenders).toEqual([]);
  });
});
