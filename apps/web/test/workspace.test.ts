import { describe, expect, it } from "vitest";
import eclipse from "../keymaps/eclipse.json";
import torvel from "../keymaps/torvel.json";
import { checkSource } from "../scripts/check-ui-discipline.ts";
import { fuzzyScore } from "../src/lib/fuzzy.ts";
import {
  defaultLayout,
  LAYOUT_VERSION,
  PANEL_REGISTRY,
  panelCollapsed,
  panelsReducer,
  parseLayout,
  serializeLayout,
  userResizes,
} from "../src/state/panels.ts";
import {
  commandForKey,
  KEYMAP_NAMES,
  KEYMAPS,
  parseKeymap,
  parseKeymapName,
} from "../src/workspace/keymap.ts";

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

  it("migrates a v1 layout: unknown panels kept, the user's collapsed choices kept", () => {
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
    expect(layout.panels.dock).toEqual({ size: panelDefault("dock"), collapsed: true });
    expect(layout.panels.projects).toEqual({ size: panelDefault("projects"), collapsed: true });
    expect(layout.panels.future).toEqual({ size: 99, collapsed: false });
  });

  it("keeps a size the user dragged to in the current version", () => {
    const stored = JSON.stringify({
      version: LAYOUT_VERSION,
      panels: { dock: { size: 260, collapsed: false } },
    });
    expect(parseLayout(stored).panels.dock).toEqual({ size: 260, collapsed: false });
  });

  // Regression: v2 wrote every size the library reported, including the ones it scaled when the
  // window grew, so a first open in a small window left 321/450 px side panels and a dock taking
  // half the height. Those sizes are not the user's, so v2 sizes migrate to the px defaults.
  it("drops v2 sizes inflated by window growth and folds the new calm defaults in", () => {
    const v2 = JSON.stringify({
      version: 2,
      panels: {
        projects: { size: 321, collapsed: false },
        palette: { size: 434, collapsed: false },
        properties: { size: 450, collapsed: false },
        dock: { size: 277, collapsed: false },
      },
    });
    const layout = parseLayout(v2);
    for (const spec of PANEL_REGISTRY) {
      expect(layout.panels[spec.id], spec.id).toEqual({
        size: spec.default,
        collapsed: spec.defaultCollapsed,
      });
    }
  });

  it("opens calm: the dock, Palette and Properties start collapsed at their px defaults", () => {
    const layout = defaultLayout();
    expect(panelCollapsed(layout, "dock")).toBe(true);
    expect(panelCollapsed(layout, "palette")).toBe(true);
    expect(panelCollapsed(layout, "properties")).toBe(true);
    expect(panelCollapsed(layout, "projects")).toBe(false);
    expect(panelDefault("projects")).toBe(248);
    expect(panelDefault("properties")).toBe(320);
  });

  it("persists only sizes the user dragged to, never a window resize or a mount", () => {
    const sizes = { projects: 315, properties: 400, main: 700 };
    expect(userResizes(sizes, { isUserInteraction: false })).toEqual([]);
    expect(userResizes(sizes, { isUserInteraction: true })).toEqual([
      { type: "resize", id: "projects", size: 315 },
      { type: "resize", id: "properties", size: 400 },
    ]);
  });
});

describe("keymaps", () => {
  it("parses both shipped profiles", () => {
    expect(commandForKey(KEYMAPS.torvel, "Mod+K")).toBe("view.commandPalette");
    expect(commandForKey(KEYMAPS.eclipse, "Mod+Y")).toBe("edit.redo");
    expect(parseKeymap(torvel)).toEqual(KEYMAPS.torvel);
    expect(parseKeymap(eclipse)).toEqual(KEYMAPS.eclipse);
  });

  // The profile once named after a commercial product is now "eclipse" (docs/CLEAN-ROOM.md);
  // a choice saved under the old id must survive the rename.
  it("maps the renamed profile id forward and unknown ids to the default", () => {
    expect(parseKeymapName("anylogic")).toBe("eclipse");
    expect(parseKeymapName("eclipse")).toBe("eclipse");
    expect(parseKeymapName("torvel")).toBe("torvel");
    expect(parseKeymapName("vim")).toBe("torvel");
    expect(parseKeymapName(undefined)).toBe("torvel");
    expect([...KEYMAP_NAMES].sort()).toEqual(Object.keys(KEYMAPS).sort());
  });

  // DESIGN.md familiarity section: F2 rename, Del, Ctrl/Cmd+C/V/D, Ctrl/Cmd+Z/Shift+Z,
  // F5 run, Ctrl/Cmd+S. Block copy and paste were missing from both profiles.
  it.each(KEYMAP_NAMES)("binds the familiar basics in the %s profile", (p) => {
    const expected = {
      F2: "edit.rename",
      Delete: "edit.delete",
      "Mod+C": "edit.copy",
      "Mod+X": "edit.cut",
      "Mod+V": "edit.paste",
      "Mod+D": "edit.duplicate",
      "Mod+Z": "edit.undo",
      F5: "run.toggle",
      "Mod+S": "project.save",
      "Mod+,": "view.settings",
    };
    for (const [key, id] of Object.entries(expected))
      expect(commandForKey(KEYMAPS[p], key), key).toBe(id);
  });

  it("refuses to rebind a reserved key, to drop one, or to bind a key twice", () => {
    expect(() => parseKeymap({ ...torvel, "run.toggle": ["Mod+S"] })).toThrow(/reserved/);
    expect(() => parseKeymap({ ...torvel, "edit.undo": [] })).toThrow(/must stay/);
    expect(() => parseKeymap({ ...torvel, "run.step": ["Mod+K"] })).toThrow(/both/);
    expect(() => parseKeymap({ ...torvel, "no.such": ["X"] })).toThrow(/unknown/);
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

  it("refuses a second expression parser in the editor: @torvel/model owns the language", () => {
    const flagged = (line: string) => checkSource("data/x.ts", line).map((v) => v.rule);
    expect(flagged("export function parseDistribution(text: string, unit: TimeUnit) {")).toEqual([
      "own-expression-parser",
    ]);
    expect(flagged("const parseDurationText = (text: string) => {")).toEqual([
      "own-expression-parser",
    ]);
    expect(
      flagged('  triangular: { min: 3, max: 3, signature: "triangular(min, mode, max)" },'),
    ).toEqual(["own-expression-parser"]);
    expect(flagged("const r = parseDistributionExpr(text, { defaultUnit: unit });")).toEqual([]);
    expect(flagged("export function readDistribution(text: string, unit: TimeUnit) {")).toEqual([]);
  });

  it("refuses a second path solver in the editor: the model's router answers for every mover", () => {
    const flagged = (line: string) => checkSource("workspace/x.ts", line).map((v) => v.rule);
    expect(flagged("function shortestPath(a: Spot, b: Spot) {")).toEqual(["own-path-solver"]);
    expect(flagged("const dijkstraWay = (graph: Graph) => {")).toEqual(["own-path-solver"]);
    expect(flagged('const route = router.way("walker", a, b);')).toEqual(["own-path-solver"]);
    expect(flagged("const floor = new FreeSpace(markup, level);")).toEqual(["own-path-solver"]);
    expect(flagged("const route = router.way(moverOf(pool), a, b);")).toEqual([]);
  });

  it("sends every wheel handler through the shared wheel mapping (UI-ARCHITECTURE §11)", () => {
    const flagged = (file: string, source: string) => checkSource(file, source).map((v) => v.rule);
    const own = "function onWheel(e: WheelEvent) { zoom(e.deltaY); }";
    expect(flagged("workspace/x/View.tsx", own)).toEqual(["own-wheel"]);
    expect(flagged("workspace/x/View.tsx", 'el.addEventListener("wheel", f);')).toEqual([
      "own-wheel",
    ]);
    expect(flagged("workspace/x/View.tsx", "<div onWheel={(e) => zoom(e.deltaY)} />")).toEqual([
      "own-wheel",
    ]);
    const shared = `import { wheelIntent } from "../canvas/wheel.ts";\n${own}`;
    expect(flagged("workspace/x/View.tsx", shared)).toEqual([]);
    expect(flagged("workspace/canvas/wheel.ts", "export const onWheel = 1;")).toEqual([]);
  });

  it("flags a button whose text swaps with state: it clips or moves; SwapLabel reserves the widest", () => {
    const flagged = (source: string) => checkSource("x.tsx", source).map((v) => v.rule);
    // The Run toggle as it was: "Resume" clipped in a fixed w-20.
    const runToggle = [
      '<CommandTextButton command={toggle} className="w-20 shrink-0">',
      "  <Icon name={toggle.icon} />",
      "  {t(`run.${cluster.toggle}`)}",
      "</CommandTextButton>",
    ].join("\n");
    expect(flagged(runToggle)).toEqual(["swapped-button-label"]);
    expect(
      flagged('<Button onClick={() => go()}>\n  {on ? t("x.done") : t("x.edit")}\n</Button>'),
    ).toEqual(["swapped-button-label"]);
    expect(
      flagged(
        '<Button>\n  <SwapLabel labels={{ a: t("x.a"), b: t("x.b") }} show={k} />\n</Button>',
      ),
    ).toEqual([]);
    // An attribute's text is not a label that resizes the button.
    expect(flagged("<Pressable>\n  <StatusDot label={t(`state.${s}`)} />\n</Pressable>")).toEqual(
      [],
    );
    expect(flagged('<span>{on ? t("x.done") : t("x.edit")}</span>')).toEqual([]);
  });

  it("flags state and accent fills used as text, but not as sized icons or text-role tokens", () => {
    const flagged = (line: string) => checkSource("x.tsx", line).map((v) => v.rule);
    expect(flagged('<span className="text-down">{msg}</span>')).toEqual(["fill-as-text"]);
    expect(flagged('<span className="text-accent">{v}</span>')).toEqual(["fill-as-text"]);
    expect(flagged('<Icon name="error" className="text-down" />')).toEqual([]);
    expect(flagged('<span className="text-danger text-accent-ink">{v}</span>')).toEqual([]);
  });

  it("keeps analysis views on theme tokens, judged colours and unit-carrying numbers", () => {
    const flagged = (file: string, line: string) => checkSource(file, line).map((v) => v.rule);
    const view = "apps/web/src/workspace/results/ResultsView.tsx";
    expect(flagged(view, 'const c = cssVar("text");')).toEqual(["analysis-dom-colour"]);
    expect(flagged(view, "const c = sampleRamp(kind, t);")).toEqual(["analysis-raw-ramp"]);
    expect(flagged(view, "const d = fmtSigned(x, 1);")).toEqual(["analysis-unitless-difference"]);
    expect(flagged(view, '<Icon name="sparkle" />')).toEqual(["analysis-ai-glyph"]);
    // The one module that turns a judged comparison into a colour may sample the ramp.
    expect(flagged("apps/web/src/workspace/results/heat.ts", "sampleRamp(k, t);")).toEqual([]);
    // Other views keep their own rules.
    expect(flagged("apps/web/src/workspace/colour-by/field.ts", "sampleRamp(k, t);")).toEqual([]);
  });

  it("judges differences only through their Holm family, never one interval at a time", () => {
    const flagged = (file: string, line: string) => checkSource(file, line).map((v) => v.rule);
    const view = "apps/web/src/workspace/experiments/GridHeatmap.tsx";
    expect(flagged(view, "const d = pairedDifference(a, b);")).toEqual(["analysis-unjudged"]);
    expect(flagged(view, "const hit = d.ci.lower > 0 || d.ci.upper < 0;")).toEqual([
      "analysis-unjudged",
      "analysis-unjudged",
    ]);
    expect(flagged(view, "const v = objectiveVerdict(dir, base, cands);")).toEqual([
      "analysis-unjudged",
    ]);
    expect(flagged(view, "const cs = comparisons(results, kpi);")).toEqual([]);
  });

  it("keeps type, shadows and theme on tokens: no Tailwind defaults and no dark: variant", () => {
    const flagged = (line: string) => checkSource("x.tsx", line).map((v) => v.rule);
    expect(flagged('<p className="text-sm md:text-base" />')).toEqual([
      "off-scale-type",
      "off-scale-type",
    ]);
    expect(flagged('"text-[0.8rem] shadow-lg"')).toEqual(["off-scale-type", "off-scale-shadow"]);
    expect(flagged('"hover:bg-raised dark:hover:bg-selected"')).toEqual(["dark-variant"]);
    // Tokens, colour classes and theme objects pass.
    expect(flagged('"text-13 text-sm-x text-muted-foreground shadow-popover shadow-none"')).toEqual(
      [],
    );
    expect(flagged('const t = { dark: "a", light: "b" };')).toEqual([]);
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

  it("flags hand-laid rows and stray switches in Properties, and only there", () => {
    const file = "apps/web/src/workspace/properties/controls.tsx";
    const flagged = (line: string, f = file) => checkSource(f, line).map((v) => v.rule);
    expect(flagged('<div className="grid grid-cols-2 gap-2">')).toEqual(["property-row"]);
    expect(flagged("<Switch checked={on} />")).toEqual(["property-row"]);
    expect(flagged('<p className="text-12">{t("x")}</p>')).toEqual(["property-row"]);
    expect(flagged('<Field label={t("x")}>{control}</Field>')).toEqual([]);
    expect(flagged("<Switch checked={on} />", "apps/web/src/workspace/Toolbar.tsx")).toEqual([]);
  });

  // Regression: Shortcuts labels and the Settings hint used text-muted, which is shadcn's muted
  // surface, and rendered nearly invisible in dark.
  it("flags text-muted, a surface colour, used as text", () => {
    const flagged = (line: string) => checkSource("x.tsx", line).map((v) => v.rule);
    expect(flagged('<span className="truncate text-muted">{label}</span>')).toEqual([
      "surface-as-text",
    ]);
    expect(flagged('<span className="text-muted-foreground">{label}</span>')).toEqual([]);
    expect(flagged('const c = ink("text-muted");')).toEqual([]);
  });

  it("flags violet, Run green and state colours in the app chrome, and only there", () => {
    const chrome = "apps/web/src/workspace/Toolbar.tsx";
    const flagged = (line: string, f = chrome) => checkSource(f, line).map((v) => v.rule);
    expect(flagged('<span className="size-1.5 rounded-full bg-accent" />')).toEqual([
      "chrome-colour",
    ]);
    expect(flagged('<Icon className="size-4 group-hover:text-accent" />')).toEqual([
      "chrome-colour",
    ]);
    expect(flagged('<ShieldCheck className="size-3.5 text-busy" />')).toEqual(["chrome-colour"]);
    expect(flagged('<path stroke="var(--accent)" />')).toEqual(["chrome-colour"]);
    expect(flagged('<span className="size-1.5 rounded-full bg-warning" />')).toEqual([]);
    expect(flagged('<span className="bg-accent-soft text-accent-ink" />')).toEqual([]);
    const canvas = "apps/web/src/workspace/canvas/GuideLines.tsx";
    expect(flagged('<path stroke="var(--accent)" />', canvas)).toEqual([]);
  });

  it("flags a focus ring other than the token, and transition-all", () => {
    const flagged = (line: string) => checkSource("x.tsx", line).map((v) => v.rule);
    expect(flagged('<div className="focus-visible:ring-2 focus-visible:ring-ring" />')).toEqual([
      "focus-ring",
      "focus-ring",
    ]);
    expect(flagged('<div className="transition-all" />')).toEqual(["transition-all"]);
    expect(flagged('<div className="focus-ring-inset transition-colors" />')).toEqual([]);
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
