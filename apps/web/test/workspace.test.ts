import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import anylogic from "../keymaps/anylogic.json";
import unbuilt from "../keymaps/unbuilt.json";
import { checkSource } from "../scripts/check-ui-discipline.ts";
import { fuzzyScore } from "../src/lib/fuzzy.ts";
import { en } from "../src/locales/en.gen.ts";
import {
  defaultLayout,
  LAYOUT_VERSION,
  PANEL_REGISTRY,
  panelsReducer,
  parseLayout,
  serializeLayout,
} from "../src/state/panels.ts";
import { commandForKey, KEYMAPS, parseKeymap } from "../src/workspace/keymap.ts";

const panelDefault = (id: string) => PANEL_REGISTRY.find((p) => p.id === id)?.default;

describe("panels reducer", () => {
  it("clamps resizes to the registry's min and max", () => {
    const spec = PANEL_REGISTRY[0];
    const s = panelsReducer(defaultLayout(), { type: "resize", id: spec.id, size: 10_000 });
    expect(s.panels[spec.id]?.size).toBe(spec.max);
  });

  it("keeps panels this build does not know through parse, serialize and reset", () => {
    const stored = JSON.stringify({
      version: 1,
      panels: { future: { size: 99, collapsed: true } },
    });
    const layout = parseLayout(stored);
    expect(layout.panels.future).toEqual({ size: 99, collapsed: true });
    expect(parseLayout(serializeLayout(layout))).toEqual(layout);
    expect(panelsReducer(layout, { type: "reset" }).panels.future).toEqual({
      size: 99,
      collapsed: true,
    });
  });

  it("falls back to defaults for a newer version or malformed JSON", () => {
    expect(parseLayout(JSON.stringify({ version: LAYOUT_VERSION + 1, panels: {} }))).toEqual(
      defaultLayout(),
    );
    expect(parseLayout("{not json")).toEqual(defaultLayout());
  });

  it("migrates a v1 dock left at the old 220px default to the current default", () => {
    const v1 = JSON.stringify({
      version: 1,
      panels: {
        dock: { size: 220, collapsed: false },
        projects: { size: 300, collapsed: true },
        future: { size: 99, collapsed: false },
      },
    });
    const layout = parseLayout(v1);
    expect(layout.version).toBe(LAYOUT_VERSION);
    expect(layout.panels.dock).toEqual({ size: panelDefault("dock"), collapsed: false });
    expect(layout.panels.projects).toEqual({ size: 300, collapsed: true });
    expect(layout.panels.future).toEqual({ size: 99, collapsed: false });
  });

  it("keeps a dock height the user dragged to, in any version", () => {
    for (const version of [1, LAYOUT_VERSION]) {
      const stored = JSON.stringify({ version, panels: { dock: { size: 260, collapsed: false } } });
      expect(parseLayout(stored).panels.dock?.size).toBe(260);
    }
  });
});

describe("keymaps", () => {
  it("parses both shipped profiles", () => {
    expect(commandForKey(KEYMAPS.unbuilt, "Mod+K")).toBe("view.commandPalette");
    expect(commandForKey(KEYMAPS.anylogic, "Mod+Y")).toBe("edit.redo");
    expect(parseKeymap(unbuilt)).toEqual(KEYMAPS.unbuilt);
    expect(parseKeymap(anylogic)).toEqual(KEYMAPS.anylogic);
  });

  it("refuses to rebind a reserved key, to drop one, or to bind a key twice", () => {
    expect(() => parseKeymap({ ...unbuilt, "run.toggle": ["Mod+S"] })).toThrow(/reserved/);
    expect(() => parseKeymap({ ...unbuilt, "edit.undo": [] })).toThrow(/must stay/);
    expect(() => parseKeymap({ ...unbuilt, "run.step": ["Mod+K"] })).toThrow(/both/);
    expect(() => parseKeymap({ ...unbuilt, "no.such": ["X"] })).toThrow(/unknown/);
  });
});

describe("fuzzyScore", () => {
  it("matches subsequences and ranks word starts above scattered letters", () => {
    expect(fuzzyScore("xyz", "Run model")).toBeNull();
    const start = fuzzyScore("rm", "Run model") ?? 0;
    const scattered = fuzzyScore("rm", "Error mode") ?? 0;
    expect(start).toBeGreaterThan(scattered);
  });
});

describe("UI discipline check", () => {
  it("flags raw elements, hex colours, arbitrary px and literal copy", () => {
    const rules = checkSource(
      "x.tsx",
      [
        "<button onClick={go}>",
        'const c = "#ff0000";',
        '<div className="w-[13px]" />',
        "<span>Hello world</span>",
      ].join("\n"),
    ).map((v) => v.rule);
    expect(rules).toEqual(
      expect.arrayContaining(["raw-element", "hex-colour", "arbitrary-px", "jsx-literal"]),
    );
  });

  it("flags state and accent fills used as text, but not as sized icons or text-role tokens", () => {
    const flagged = (line: string) => checkSource("x.tsx", line).map((v) => v.rule);
    expect(flagged('<span className="text-down">{msg}</span>')).toEqual(["fill-as-text"]);
    expect(flagged('<span className="text-accent">{v}</span>')).toEqual(["fill-as-text"]);
    expect(flagged('<CircleX className="size-3.5 text-down" />')).toEqual([]);
    expect(flagged('<span className="text-danger text-accent-ink">{v}</span>')).toEqual([]);
  });

  it("flags the retired orange brand tokens, which no longer generate any style", () => {
    const flagged = (line: string) => checkSource("x.tsx", line).map((v) => v.rule);
    expect(flagged('<span className="bg-brand-soft text-accent-ink" />')).toEqual([
      "retired-token",
    ]);
    expect(flagged('<path stroke="var(--brand)" />')).toEqual(["retired-token"]);
    expect(flagged("const c = colors[theme].brand;")).toEqual(["retired-token"]);
    expect(flagged("type Id = string & { [objectIdBrand]: true }; // branded")).toEqual([]);
  });

  it("allows kit components, t() copy and an explained opt-out", () => {
    const src = [
      '<Button onClick={go}>{t("cmd.run")}</Button>',
      "// ui-discipline-ignore: canvas needs a literal",
      '<svg fill="#fff" />',
    ].join("\n");
    expect(checkSource("x.tsx", src)).toEqual([]);
  });
});

describe("message catalog", () => {
  it("en.gen.ts mirrors a sorted en.json (run scripts/gen-messages.ts after editing)", () => {
    const json = JSON.parse(
      readFileSync(new URL("../src/locales/en.json", import.meta.url), "utf8"),
    ) as Record<string, string>;
    const keys = Object.keys(json);
    expect(keys).toEqual([...keys].sort());
    expect(en).toEqual(json);
  });
});
