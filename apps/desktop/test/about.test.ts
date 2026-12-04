import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { en } from "../../web/src/locales/en.gen.ts";
import { aboutPanel } from "../src/about.ts";

describe("About pane", () => {
  it("points every user at the disclaimer and the security policy", () => {
    const panel = aboutPanel("1.2.3", en["about.credits"]);
    expect(panel.applicationVersion).toBe("1.2.3");
    expect(panel.credits).toContain("DISCLAIMER.md");
    expect(panel.credits).toContain("SECURITY.md");
    for (const file of ["DISCLAIMER.md", "SECURITY.md"])
      expect(existsSync(new URL(`../../../${file}`, import.meta.url))).toBe(true);
  });
});
