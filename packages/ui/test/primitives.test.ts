import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Button } from "../src/Button.tsx";
import { parseNumber } from "../src/Input.tsx";
import { litSegments } from "../src/Meter.tsx";
import { TooltipProvider } from "../src/Tooltip.tsx";

describe("litSegments", () => {
  it("lights only fully reached segments", () => {
    expect(litSegments(0, 10)).toBe(0);
    expect(litSegments(0.09, 10)).toBe(0);
    expect(litSegments(0.1, 10)).toBe(1);
    expect(litSegments(0.3, 10)).toBe(3);
    expect(litSegments(1, 24)).toBe(24);
  });

  it("clamps out-of-range and non-finite values", () => {
    expect(litSegments(-1, 10)).toBe(0);
    expect(litSegments(2, 10)).toBe(10);
    expect(litSegments(Number.NaN, 10)).toBe(0);
  });
});

describe("parseNumber", () => {
  const any = { min: -Infinity, max: Infinity, integer: false };
  it("accepts finite numbers and digit separators", () => {
    expect(parseNumber("12.5", any)).toBe(12.5);
    expect(parseNumber(" 1_000 ", any)).toBe(1000);
  });
  it("rejects empty, non-numeric, out-of-range and fractional-when-integer input", () => {
    expect(parseNumber("", any)).toBeNull();
    expect(parseNumber("abc", any)).toBeNull();
    expect(parseNumber("Infinity", any)).toBeNull();
    expect(parseNumber("-1", { ...any, min: 0 })).toBeNull();
    expect(parseNumber("1.5", { ...any, integer: true })).toBeNull();
  });
});

describe("toasts", () => {
  it("use kit type and token colours, not Sonner's defaults", async () => {
    const { Toaster } = await import("../src/components/sonner.tsx");
    const el = Toaster({}) as { props: { toastOptions: { classNames: Record<string, string> } } };
    const { toast, description } = el.props.toastOptions.classNames;
    expect(toast).toContain("font-sans");
    expect(description).toContain("text-muted-foreground");
    // Sonner dims the body with opacity, which fails contrast on the popover surface.
    expect(description).toContain("opacity-100");
  });
});

describe("Button disabledReason", () => {
  it("stays in the tab order, says why and swallows the click", () => {
    let clicked = false;
    const html = renderToStaticMarkup(
      createElement(TooltipProvider, null, [
        createElement(
          Button,
          { key: "b", disabledReason: "Stop the run first", onClick: () => (clicked = true) },
          "Edit",
        ),
      ]),
    );
    expect(html).toContain('aria-disabled="true"');
    expect(html).toContain('aria-description="Stop the run first"');
    expect(html).not.toMatch(/\sdisabled=""/);
    expect(clicked).toBe(false);
  });
});

describe("invalid field focus", () => {
  it("draws one ring in the danger colour while an invalid field is focused, not violet around red", async () => {
    const { readFileSync } = await import("node:fs");
    const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
    const block = /@utility field-invalid \{([\s\S]*?)\n\}/.exec(css)?.[1] ?? "";
    expect(block).toMatch(/:focus-visible[\s\S]*outline-color:\s*var\(--danger\)/);
    expect(block).toMatch(/:focus-visible[\s\S]*box-shadow:\s*none/);
  });
});
