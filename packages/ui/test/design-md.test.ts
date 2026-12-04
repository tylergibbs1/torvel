import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  bodyOf,
  designTokens,
  floatingRecipe,
  renderDesignMd,
  renderDesignModule,
  renderFrontmatter,
  type Tree,
} from "../scripts/design-md.ts";
import { colors } from "../src/tokens.ts";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const doc = read("../../../docs/DESIGN.md");

function at(tree: Tree, path: string): unknown {
  return path
    .split(".")
    .reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], tree);
}

describe("DESIGN.md generator", () => {
  it("docs/DESIGN.md and the module served over MCP and the CLI are up to date", () => {
    // Fails after a token or prose change: run `pnpm gen:design-md`.
    expect(doc).toBe(renderDesignMd(doc));
    expect(read("../../commands/src/design.generated.ts")).toBe(renderDesignModule(doc));
  });

  it("replaces only the frontmatter and keeps the prose byte for byte", () => {
    const prose = "# Title\n\nHand-written rules.\n";
    const once = renderDesignMd(prose);
    expect(once.startsWith(renderFrontmatter())).toBe(true);
    expect(bodyOf(once)).toBe(prose);
    expect(renderDesignMd(once)).toBe(once);
    expect(renderDesignMd(`---\nname: Old\n---\n\n${prose}`)).toBe(once);
  });

  it("resolves every component reference to a token", () => {
    const tokens = designTokens();
    const refs = [...renderFrontmatter().matchAll(/"\{([^}]+)\}"/g)].map((m) => m[1] as string);
    expect(refs.length).toBeGreaterThan(50);
    for (const ref of refs) expect(at(tokens, ref), ref).toBeDefined();
  });

  it("splits colours into shared, dark and light groups with the same names", () => {
    const c = designTokens().colors as Record<string, Record<string, string> | string>;
    const dark = c.dark as Record<string, string>;
    const light = c.light as Record<string, string>;
    expect(Object.keys(dark)).toEqual(Object.keys(light));
    for (const [name, value] of Object.entries(c)) {
      if (typeof value === "string") {
        expect(colors.light[name as keyof typeof colors.light], name).toBe(value);
      }
    }
    expect(dark.primary).toBe(colors.dark.primary);
    expect(light.primary).toBe(colors.light.primary);
  });

  it("reads the floating chrome recipe from floating.ts", () => {
    const f = floatingRecipe();
    expect(f.fill).toBe(92);
    expect(f.blur).toBe("14px");
    expect(f.shadow.light.startsWith("0 0 0 1px rgb(0 0 0 / 0.07)")).toBe(true);
    expect(f.shadow.dark).toContain("0 0 0 1px rgb(255 255 255 / 0.07)");
  });

  it("emits YAML the spec linter accepts: double-quoted strings, quoted odd keys, 2-space nesting", () => {
    const lines = renderFrontmatter().trim().split("\n").slice(2, -1);
    for (const line of lines) {
      expect(line, line).toMatch(/^( {2})*([A-Za-z_][\w-]*|"[^"]+"): ?(-?\d+(\.\d+)?|".*")?$/);
    }
  });
});
