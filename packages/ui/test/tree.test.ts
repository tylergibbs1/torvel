import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Tree } from "../src/Tree.tsx";

/** The classes of the element carrying `text`, in rendered markup. */
function classesOf(html: string, text: string): string[] {
  const at = html.indexOf(`>${text}<`);
  const open = html.lastIndexOf("<span", at);
  const cls = /class="([^"]*)"/.exec(html.slice(open, at))?.[1] ?? "";
  return cls.split(/\s+/);
}

const render = (selected: boolean) =>
  renderToStaticMarkup(
    createElement(Tree, {
      "aria-label": "Project",
      nodes: [{ id: "a", label: "Raw material arrivals", hint: "Source" }],
      selectedIds: new Set(selected ? ["a"] : []),
      onSelect: () => {},
    }),
  );

describe("Tree rows", () => {
  it("give the name the row's width: a resting kind hint takes no space, selected or not", () => {
    // An invisible hint that still lays out (opacity 0) reserves a different width per kind, so
    // "Raw material arrivals" truncated beside an unseen "Source" while "Raw stock" fit.
    for (const selected of [false, true]) {
      const hint = classesOf(render(selected), "Source");
      expect(hint, `selected: ${selected}`).toContain("hidden");
      expect(hint).not.toContain("opacity-0");
      expect(hint).toContain("group-hover:inline");
      // A focused row keeps its whole name: the kind does not push in on keyboard focus.
      expect(hint.some((c) => c.includes("focus"))).toBe(false);
    }
  });

  it("keeps the full name on the row for hover and for assistive tech", () => {
    const html = render(false);
    expect(html).toContain('title="Raw material arrivals"');
    expect(html).toContain('aria-label="Raw material arrivals"');
  });
});
