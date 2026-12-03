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
