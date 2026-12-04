import { readdirSync, readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BrandLogo } from "../src/BrandLogo.tsx";
import { BRAND_LOGOS, type BrandName } from "../src/brand-logos.ts";

const DIR = new URL("../assets/brand-logos/", import.meta.url);
const files = readdirSync(DIR).filter((f) => f.endsWith(".svg"));
const read = (f: string) => readFileSync(new URL(f, DIR), "utf8");

/** Elements a static logo may contain; anything else (script, foreignObject, use, image…) fails. */
const ALLOWED = new Set(["svg", "path", "title", "defs", "style"]);

describe("brand logo sources", () => {
  it.each(files)("%s carries nothing executable or external", (f) => {
    const svg = read(f);
    const tags = [...svg.matchAll(/<\s*([a-zA-Z][\w:-]*)/g)].map((m) => (m[1] ?? "").toLowerCase());
    expect(tags.filter((t) => !ALLOWED.has(t))).toEqual([]);
    expect(svg).not.toMatch(/\son\w+\s*=/i);
    expect(svg).not.toMatch(/(?:xlink:)?href\s*=/i);
    expect(svg).not.toMatch(/url\s*\(|@import|javascript:|data:/i);
    expect(svg).not.toMatch(/<!ENTITY|<!DOCTYPE/i);
  });

  it("every file is used by a logo, and every logo's files exist", () => {
    const used = Object.values(BRAND_LOGOS).flatMap((l) => [...l.files]);
    expect([...new Set(used)].sort()).toEqual([...files].sort());
  });

  it.each(Object.keys(BRAND_LOGOS) as BrandName[])("%s matches its source file", (brand) => {
    const logo = BRAND_LOGOS[brand];
    for (const f of logo.files) {
      const svg = read(f);
      expect(svg).toContain(`d="${logo.d}"`);
      expect(svg).toContain(`viewBox="${logo.viewBox.join(" ")}"`);
    }
  });
});

describe("BrandLogo", () => {
  it("is labelled with the product name, or hidden when text beside it names the product", () => {
    const named = renderToStaticMarkup(createElement(BrandLogo, { product: "cursor" }));
    expect(named).toContain('aria-label="Cursor"');
    const hidden = renderToStaticMarkup(
      createElement(BrandLogo, { product: "cursor", decorative: true }),
    );
    expect(hidden).toContain('aria-hidden="true"');
    expect(hidden).not.toContain("aria-label");
  });

  it("keeps the owner's colours for light and dark surfaces", () => {
    const out = renderToStaticMarkup(createElement(BrandLogo, { product: "codex" }));
    expect(out).toContain("light-dark(#111, #fff)");
  });
});
