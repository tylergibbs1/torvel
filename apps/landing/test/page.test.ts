import { describe, expect, test } from "vitest";
import { render } from "../src/render.tsx";

const html = render();

describe("the landing page", () => {
  test("leads with the tagline", () => {
    expect(html).toContain("Run it before you build it.");
  });

  test("links nowhere off the site: the repository is private until the first release", () => {
    const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1] ?? "");
    expect(hrefs.filter((h) => !h.startsWith("#") && !h.startsWith("/"))).toEqual([]);
    expect(html).not.toMatch(/github\.com/i);
  });

  test("every in-page link has a target", () => {
    const ids = new Set([...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));
    const anchors = [...html.matchAll(/href="#([^"]+)"/g)].map((m) => m[1]);
    expect(anchors.filter((a) => !ids.has(a))).toEqual([]);
  });

  test("collects nothing: no forms, inputs or third-party scripts", () => {
    expect(html).not.toMatch(/<(form|input|textarea|iframe)\b/);
    expect(html).not.toMatch(/<script\b/);
  });

  test("every image says what it shows", () => {
    for (const img of html.match(/<img\b[^>]*>/g) ?? []) expect(img).toMatch(/alt="[^"]{20,}"/);
  });
});
