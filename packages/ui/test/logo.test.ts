import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { brandAssets } from "../scripts/brand-assets.ts";
import { Logo } from "../src/Logo.tsx";
import { drawingFor, MARK } from "../src/logo-geometry.ts";

/** Every coordinate and radius of a path (arc rotation and flags excluded). */
function pathNumbers(d: string): number[] {
  const out: number[] = [];
  for (const [, cmd, args] of d.matchAll(/([MHVAZ])([^MHVAZ]*)/g)) {
    const n = (args ?? "")
      .trim()
      .split(/[\s,]+/)
      .filter(Boolean)
      .map(Number);
    if (cmd === "A") out.push(...[n[0], n[1], n[5], n[6]].map((v) => v ?? Number.NaN));
    else out.push(...n);
  }
  return out;
}

describe("logo", () => {
  it("puts every edge and radius on an even unit, so 16 px lands on whole pixels", () => {
    for (const drawing of Object.values(MARK))
      for (const d of [drawing.built, drawing.open]) {
        const odd = pathNumbers(d).filter((v) => !Number.isInteger(v / 2));
        expect(odd).toEqual([]);
      }
  });

  it("draws the merged small mark at 20 px and below, the modules above", () => {
    expect([16, 20, 24, 32].map(drawingFor)).toEqual(["small", "small", "modules", "modules"]);
    const html = (size: 20 | 24) =>
      renderToStaticMarkup(createElement(Logo, { size, label: "Torvel" }));
    expect(html(20)).toContain('data-drawing="small"');
    expect(html(24)).toContain('data-drawing="modules"');
    expect(html(20)).toContain('aria-label="Torvel"');
  });

  it("marks its root as the brand mark, the one element the scanner lets carry the accent", () => {
    const html = renderToStaticMarkup(createElement(Logo, { size: 32, label: "Torvel" }));
    expect(html).toMatch(/^<svg[^>]* data-brand-mark=""/);
  });

  it("has generated favicons and app icons that match the geometry (pnpm gen:brand)", () => {
    const root = new URL("../../../", import.meta.url);
    for (const [path, data] of brandAssets()) {
      const onDisk = readFileSync(new URL(path, root));
      expect(onDisk.equals(Buffer.from(data)), `${path} is stale; run pnpm gen:brand`).toBe(true);
    }
  });
});
