import { readFileSync } from "node:fs";
import { Stat } from "@torvel/ui";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SpecimenCard } from "../src/kit/KitGallery.tsx";
import { docs, SPECIMEN_IDS, SPECIMENS } from "../src/kit/specimens.tsx";

describe("kit gallery", () => {
  it("documents every specimen with What, Usage, Do and Don't", () => {
    expect(Object.keys(SPECIMENS).sort()).toEqual([...SPECIMEN_IDS].sort());
    for (const id of SPECIMEN_IDS) {
      const d = docs[id];
      for (const text of [d.name, d.what, d.usage, d.do, d.dont])
        expect(text.length, id).toBeGreaterThan(0);
    }
  });

  it.each(
    SPECIMEN_IDS.flatMap(
      (id) =>
        [
          [id, "dark"],
          [id, "light"],
        ] as const,
    ),
  )("renders %s in %s", (id, theme) => {
    const html = renderToStaticMarkup(<SpecimenCard id={id} theme={theme} />);
    expect(html).toContain(`data-theme="${theme}"`);
    expect(html).toContain(`data-handle="kit:${id}:${theme}"`);
  });
});

/**
 * Exports of @torvel/ui that render nothing of their own, so they need no gallery entry. Every
 * other PascalCase value export is a component and must appear in a specimen (UI-ARCHITECTURE §3).
 */
const NOT_VISUAL: readonly string[] = [];

/**
 * Components the design allows only inside another kit component, so their specimen is that
 * component's: a Switch lives only in a Section header (DESIGN.md "Don't").
 */
const SHOWN_BY: Readonly<Record<string, string>> = { Switch: "Section" };

/** PascalCase value exports of packages/ui/src/index.ts (types and CONSTANTS left out). */
function exportedComponents(): string[] {
  const index = readFileSync(new URL("../../../packages/ui/src/index.ts", import.meta.url), "utf8");
  return [...index.matchAll(/export\s*\{([^}]*)\}/g)]
    .flatMap((m) => (m[1] ?? "").split(","))
    .map((name) => name.trim())
    .filter((name) => /^[A-Z][a-z]/.test(name) && !NOT_VISUAL.includes(name));
}

describe("kit gallery coverage", () => {
  it("has a specimen for every component @torvel/ui exports", () => {
    const gallery = ["../src/kit/specimens.tsx", "../src/kit/KitGallery.tsx"]
      .map((f) => readFileSync(new URL(f, import.meta.url), "utf8"))
      .join("\n");
    const components = exportedComponents();
    expect(components.length).toBeGreaterThan(40);
    const missing = components.filter(
      (name) => !new RegExp(`<${SHOWN_BY[name] ?? name}[\\s/>]`).test(gallery),
    );
    expect(missing).toEqual([]);
  });
});

describe("Stat", () => {
  it("wraps a long label instead of cutting it off", () => {
    const html = renderToStaticMarkup(<Stat label="Mean station utilization" value="81.2" />);
    const label = /<div class="([^"]*)">Mean station utilization<\/div>/.exec(html);
    expect(label?.[1]).toBeDefined();
    expect(label?.[1]).not.toMatch(/\b(truncate|line-clamp-\d|whitespace-nowrap)\b/);
  });
});

/**
 * Kit geometry the shadcn defaults used to override (docs/audits/conformance-properties.md rows
 * 1, 35 and 45), checked on every specimen's markup.
 */
describe("kit geometry", () => {
  const all = SPECIMEN_IDS.map((id) => renderToStaticMarkup(<SpecimenCard id={id} theme="dark" />));
  const html = all.join("\n");

  it("sizes every text input by its container, not the browser's 20-character default", () => {
    const inputs = html.match(/<input\b[^>]*>/g) ?? [];
    expect(inputs.length).toBeGreaterThan(0);
    for (const input of inputs)
      if (!/type="(checkbox|radio|range|hidden)"|aria-hidden="true"/.test(input))
        expect(input).toMatch(/\bsize="1"/);
  });

  it("never joins segmented options into one bar (each keeps its own radius)", () => {
    expect(html).toContain('data-slot="toggle-group"');
    expect(html).not.toContain('data-spacing="0"');
  });

  it("keeps addons inside their field (no negative margins)", () => {
    expect(html).not.toMatch(/(?:^|\s)has-\[>button\]:m[lr]-\[-/);
  });

  it("marks field controls invalid and disabled with designed colours, never a translucent ring or opacity", () => {
    const FIELD_SLOTS =
      /data-slot="(input-group|input|select-trigger|switch|toggle-group-item|label)"/;
    const controls = (html.match(/<[a-z]+\b[^>]*>/g) ?? []).filter((tag) => FIELD_SLOTS.test(tag));
    expect(controls.length).toBeGreaterThan(0);
    for (const tag of controls)
      expect(tag).not.toMatch(/ring-destructive\/\d+|disabled:opacity-50/);
  });
});
