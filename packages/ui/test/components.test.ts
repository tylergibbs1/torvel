import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkComponents, customFilesFrom } from "../scripts/check-components.ts";
import { renderTokensCss } from "../src/tokens.ts";

const base = {
  shadcn: ["button"],
  customFiles: ["packages/ui/src/Meter.tsx"],
  primitives: ["button"],
  kit: [
    { file: "Button.tsx", source: 'import { Button } from "#components/button";' },
    { file: "Meter.tsx", source: "export function Meter() {}" },
  ],
};

describe("checkComponents (UI-ARCHITECTURE §3a)", () => {
  it("accepts shadcn primitives, adapters over them, and justified custom components", () => {
    expect(checkComponents(base)).toEqual([]);
  });

  it("rejects a primitive that is neither from the shadcn registry nor justified", () => {
    expect(checkComponents({ ...base, primitives: ["button", "fancy-knob"] })).toEqual([
      "packages/ui/src/components/fancy-knob.tsx: not in shadcn-registry.json and not justified in CUSTOM-COMPONENTS.md",
    ]);
  });

  it("rejects a hand-rolled kit component with no justification", () => {
    const kit = [...base.kit, { file: "Knob.tsx", source: "export function Knob() {}" }];
    expect(checkComponents({ ...base, kit })).toHaveLength(1);
  });

  it("rejects shadcn's bg-accent hover idiom in a primitive, since accent is violet here", () => {
    const primitiveSources = [
      { name: "button", source: '"focus:bg-raised hover:bg-hover"' },
      { name: "menu", source: '"focus:bg-accent focus:text-accent-foreground"' },
    ];
    expect(checkComponents({ ...base, primitiveSources })).toEqual([
      expect.stringContaining("src/components/menu.tsx"),
    ]);
  });

  it('rejects bare data-selected variants on cmdk rows, which cmdk sets to "false" too', () => {
    const cmdk = 'import { Command } from "cmdk";\n';
    const primitiveSources = [
      { name: "ok", source: `${cmdk}"data-[selected=true]:bg-raised"` },
      { name: "bad", source: `${cmdk}"data-selected:bg-raised"` },
      { name: "not-cmdk", source: '"data-selected:bg-raised"' },
    ];
    expect(checkComponents({ ...base, primitiveSources })).toEqual([
      expect.stringContaining("src/components/bad.tsx"),
    ]);
  });

  it("flags registry entries whose file was deleted", () => {
    expect(checkComponents({ ...base, shadcn: ["button", "slider"] })).toHaveLength(1);
  });

  it("reads justified files from the CUSTOM-COMPONENTS.md table", () => {
    const md = readFileSync(new URL("../CUSTOM-COMPONENTS.md", import.meta.url), "utf8");
    expect(customFilesFrom(md)).toContain("packages/ui/src/StatusDot.tsx");
  });
});

describe("tokens.css", () => {
  it("is regenerated from tokens.ts", () => {
    const css = readFileSync(new URL("../src/tokens.css", import.meta.url), "utf8");
    expect(css).toBe(renderTokensCss());
  });
});
