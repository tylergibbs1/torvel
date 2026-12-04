import { readFileSync } from "node:fs";
import { Resvg } from "@resvg/resvg-js";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { brandAssets } from "../scripts/brand-assets.ts";
import { Logo } from "../src/Logo.tsx";
import { drawingFor, MARK, WORDMARK } from "../src/logo-geometry.ts";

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

  it("sets the wordmark in its box: from x 0 to its width, ascender 17, rounds overshoot 0.3", () => {
    // Rendered at 10 px per unit with a 3-unit margin; every inked pixel must sit in the box.
    const scale = 10;
    const margin = 3;
    const box = { left: 0, right: WORDMARK.width, top: -17, bottom: 0.3 };
    const strokes = WORDMARK.paths
      .map(
        (d) => `<path d="${d}" fill="none" stroke="#000" stroke-width="${WORDMARK.strokeWidth}"/>`,
      )
      .join("");
    const width = box.right - box.left + 2 * margin;
    const height = box.bottom - box.top + 2 * margin;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box.left - margin} ${box.top - margin} ${width} ${height}">${strokes}</svg>`;
    const image = new Resvg(svg, { fitTo: { mode: "zoom", value: scale } }).render();
    // `pixels` copies the buffer on every read: take it once.
    const pixels = image.pixels;
    const ink = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
    for (let y = 0; y < image.height; y++)
      for (let x = 0; x < image.width; x++) {
        if ((pixels[(y * image.width + x) * 4 + 3] ?? 0) < 128) continue;
        ink.left = Math.min(ink.left, x);
        ink.right = Math.max(ink.right, x + 1);
        ink.top = Math.min(ink.top, y);
        ink.bottom = Math.max(ink.bottom, y + 1);
      }
    const unit = (px: number, origin: number) => Math.round((px / scale + origin) * 10) / 10;
    expect({
      left: unit(ink.left, box.left - margin),
      right: unit(ink.right, box.left - margin),
      top: unit(ink.top, box.top - margin),
      bottom: unit(ink.bottom, box.top - margin),
    }).toEqual(box);
  });

  it("has generated favicons and app icons that match the geometry (pnpm gen:brand)", () => {
    const root = new URL("../../../", import.meta.url);
    for (const [path, data] of brandAssets()) {
      const onDisk = readFileSync(new URL(path, root));
      expect(onDisk.equals(Buffer.from(data)), `${path} is stale; run pnpm gen:brand`).toBe(true);
    }
  });
});
