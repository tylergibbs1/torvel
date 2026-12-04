import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BoundedInput } from "../src/Bounded.tsx";
import { NumberInput } from "../src/Input.tsx";

// Chromium keeps aria-valuenow as a 32-bit float, so a field holding 0.2 reached screen readers
// as 0.20000000298023224 (a native <input type="number"> does the same). The value text, which
// they read in preference, is the field's own text with its unit.
describe("number fields for assistive tech", () => {
  it("state the value as the field shows it, with its unit", () => {
    const html = renderToStaticMarkup(
      createElement(NumberInput, {
        value: 0.2,
        onChange: () => {},
        unit: "m",
        "aria-label": "Thickness",
      }),
    );
    expect(html).toContain('aria-valuenow="0.2"');
    expect(html).toContain('aria-valuetext="0.2 m"');
  });

  it("state a limit as its number, and no limit in words", () => {
    const render = (value: Parameters<typeof BoundedInput>[0]["value"]) =>
      renderToStaticMarkup(
        createElement(BoundedInput, {
          value,
          onChange: () => {},
          labels: { unlimited: "Unlimited" },
          unit: "entities",
          "aria-label": "Capacity",
        }),
      );
    expect(render({ kind: "finite", value: 3 })).toContain('aria-valuetext="3 entities"');
    expect(render({ kind: "unbounded" })).toContain('aria-valuetext="Unlimited"');
  });
});
