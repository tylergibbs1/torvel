import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Icon, type IconSize } from "../src/Icon.tsx";
import { type Glyph, ICON_NAMES, ICONS } from "../src/icon-paths.ts";

/** Absolute end points of every segment in a path (control points left out). */
function endPoints(d: string): [number, number][] {
  const out: [number, number][] = [];
  let x = 0;
  let y = 0;
  let start: [number, number] = [0, 0];
  const arity: Record<string, number> = {
    M: 2,
    L: 2,
    H: 1,
    V: 1,
    C: 6,
    S: 4,
    Q: 4,
    T: 2,
    A: 7,
    Z: 0,
  };
  for (const [, cmd = "", args = ""] of d.matchAll(/([MLHVCSQTAZ])([^MLHVCSQTAZ]*)/gi)) {
    const nums = (args.match(/-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/gi) ?? []).map(Number);
    const up = cmd.toUpperCase();
    const rel = cmd !== up;
    const n = arity[up] ?? 0;
    if (n === 0) {
      [x, y] = start;
      out.push([x, y]);
      continue;
    }
    for (let i = 0; i + n <= nums.length; i += n) {
      const a = nums.slice(i, i + n);
      const last = (k: number) => a[a.length - k] ?? 0;
      if (up === "H") x = (rel ? x : 0) + last(1);
      else if (up === "V") y = (rel ? y : 0) + last(1);
      else {
        x = (rel ? x : 0) + last(2);
        y = (rel ? y : 0) + last(1);
      }
      if (up === "M" && i === 0) start = [x, y];
      out.push([x, y]);
    }
  }
  return out;
}

const glyphs = (): [string, Glyph][] =>
  ICON_NAMES.flatMap((name) => {
    const def = ICONS[name];
    return [
      [name, def],
      ...("small" in def ? [[`${name} (12 px)`, def.small] as [string, Glyph]] : []),
    ];
  });

describe("icon set", () => {
  it("names every icon in kebab case", () => {
    for (const name of ICON_NAMES) expect(name).toMatch(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/);
  });

  it.each(glyphs())("keeps %s inside the 16 px grid's live area", (_name, g) => {
    const paths = [g.stroke, g.fill, g.dash].filter((d): d is string => Boolean(d));
    expect(paths.length).toBeGreaterThan(0);
    for (const d of paths)
      for (const [px, py] of endPoints(d)) {
        expect(px).toBeGreaterThanOrEqual(1);
        expect(px).toBeLessThanOrEqual(15);
        expect(py).toBeGreaterThanOrEqual(1);
        expect(py).toBeLessThanOrEqual(15);
      }
  });

  it("draws no two icons alike", () => {
    const seen = new Map<string, string>();
    for (const name of ICON_NAMES) {
      const key = JSON.stringify(ICONS[name]);
      expect(seen.get(key), name).toBeUndefined();
      seen.set(key, name);
    }
  });
});

describe("Icon", () => {
  const html = (size: IconSize = 16, label?: string) =>
    renderToStaticMarkup(
      createElement(Icon, { name: "warning", size, ...(label ? { label } : {}) }),
    );

  it("is hidden from assistive tech unless it is labelled", () => {
    expect(html()).toContain('aria-hidden="true"');
    const labelled = html(16, "Warning");
    expect(labelled).toContain('role="img"');
    expect(labelled).toContain('aria-label="Warning"');
    expect(labelled).not.toContain("aria-hidden");
  });

  it.each([12, 16, 20] as const)(
    "draws in currentColor with a stroke that holds at %i px",
    (size) => {
      const out = html(size);
      expect(out).toContain(`width="${size}"`);
      expect(out).toContain('vector-effect="non-scaling-stroke"');
      expect(out).toMatch(/stroke-width="(?:1|1\.25)"/);
      expect(out).not.toMatch(/#[0-9a-f]{3,6}\b/i);
      for (const paint of out.matchAll(/(?:fill|stroke)="([^"]+)"/g))
        expect(["currentColor", "none"]).toContain(paint[1]);
    },
  );

  it("uses the simpler drawing at 12 px where one exists", () => {
    const at = (size: IconSize) =>
      renderToStaticMarkup(createElement(Icon, { name: "chevron-down", size }));
    expect(at(12)).toContain(ICONS["chevron-down"].small.stroke);
    expect(at(16)).toContain(ICONS["chevron-down"].stroke);
  });
});
