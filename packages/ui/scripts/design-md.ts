/**
 * Builds the YAML frontmatter of docs/DESIGN.md in the Google Labs DESIGN.md format
 * (github.com/google-labs-code/design.md, version "alpha") from tokens.ts, ramps.ts, states.ts and
 * floating.ts. Run `pnpm gen:design-md`; `pnpm check:design-md` fails when the file is stale.
 *
 * Conventions beyond the spec (it has no theme or shadow keys):
 * - `colors.dark` and `colors.light` hold the theme-dependent colours under the same names; a colour
 *   that is identical in both themes sits at the top of `colors` (the spec's own mode-group pattern).
 * - `elevation` is an extension key holding box-shadow strings per theme.
 * - Component shadows are inlined from `elevation.dark` (the linter resolves references only into
 *   spec keys). Unknown component properties (boxShadow, outline…) are spec-legal with a warning.
 * - Component references point at the dark theme (the default); swap `dark` for `light` in the
 *   path for the light value.
 */
import { floatingSurface } from "../src/floating.ts";
import { CELL_TINT_ALPHA, HATCH, RAMP_INK, RAMPS, rampGradient } from "../src/ramps.ts";
import { BLOCK_STATES, STATE_SHAPE, STATE_TOKEN } from "../src/states.ts";
import {
  type ColorToken,
  colors,
  controlHeight,
  duration,
  ease,
  fontFamily,
  fontFeatures,
  fontSize,
  panel,
  radii,
  type ShadowSet,
  shadows,
  space,
  type ThemeName,
} from "../src/tokens.ts";

type Scalar = string | number;
export interface Tree {
  readonly [key: string]: Scalar | Tree;
}

const THEMES: readonly ThemeName[] = ["dark", "light"];
const px = (n: number) => `${n}px`;

/** Resolves `var(--token)` inside a shadow so the spec carries concrete values. */
const resolveVars = (value: string, theme: ThemeName) =>
  value.replace(/var\(--([\w-]+)\)/g, (whole, name: string) =>
    name in colors[theme] ? colors[theme][name as ColorToken] : whole,
  );

function colorTokens(): Tree {
  const names = Object.keys(colors.dark) as ColorToken[];
  const shared = names.filter((n) => colors.dark[n] === colors.light[n]);
  const themed = names.filter((n) => colors.dark[n] !== colors.light[n]);
  const ramp = (kind: keyof typeof RAMPS) =>
    Object.fromEntries(RAMPS[kind].map((hex, i) => [`${kind}-${i + 1}`, hex]));
  return {
    ...Object.fromEntries(shared.map((n) => [n, colors.dark[n]])),
    ...Object.fromEntries(
      THEMES.map((t) => [t, Object.fromEntries(themed.map((n) => [n, colors[t][n]]))]),
    ),
    ramp: {
      ...ramp("sequential"),
      ...ramp("diverging"),
      "ink-on-light-stop": RAMP_INK.dark,
      "ink-on-dark-stop": RAMP_INK.light,
    },
  };
}

const sans = fontFamily.sans[0];
const mono = fontFamily.mono[0];

function typographyTokens(): Tree {
  const step = (k: keyof typeof fontSize, weight: number, family: string = sans): Tree => {
    const f = fontSize[k];
    return {
      fontFamily: family,
      fontSize: px(f.size),
      fontWeight: weight,
      lineHeight: px(f.line),
      letterSpacing: `${f.tracking}em`,
      fontFeature: family === mono ? '"tnum"' : fontFeatures,
    };
  };
  return {
    ...Object.fromEntries(
      Object.keys(fontSize).map((k) => [`text-${k}`, step(Number(k) as 13, 400)]),
    ),
    label: step(12, 400),
    control: step(13, 500),
    title: step(13, 600),
    "kpi-md": { ...step(20, 300), fontFeature: `"tnum", ${fontFeatures}` },
    "kpi-lg": { ...step(32, 300), fontFeature: `"tnum", ${fontFeatures}` },
    value: step(12, 400, mono),
    "value-13": step(13, 400, mono),
  };
}

function spacingTokens(): Tree {
  return {
    ...Object.fromEntries(Object.entries(space).map(([k, v]) => [k.replace(".", "-"), px(v)])),
    "control-height": Object.fromEntries(Object.entries(controlHeight).map(([k, v]) => [k, px(v)])),
    panel: Object.fromEntries(Object.entries(panel).map(([k, v]) => [k, px(v)])),
  };
}

/** The float shadow token, once floating.ts is confirmed to use it. */
function floatShadow(theme: ThemeName): string {
  if (!/(?:^|\s)shadow-float(?:\s|$)/.test(floatingSurface))
    throw new Error("floating.ts no longer uses the shadow-float token");
  return shadows[theme].float;
}

/** The floating chrome recipe, read from the Tailwind classes in floating.ts. */
export function floatingRecipe(): {
  fill: number;
  blur: string;
  shadow: Record<ThemeName, string>;
} {
  const arbitrary = (re: RegExp) => {
    const m = floatingSurface.match(re)?.[1];
    if (m === undefined) throw new Error(`floating.ts no longer matches ${re}`);
    return m.replaceAll("_", " ").replace(/,(?=\S)/g, ", ");
  };
  return {
    fill: Number(arbitrary(/(?:^|\s)bg-background\/(\d+)/)),
    blur: arbitrary(/backdrop-blur-\[([^\]]+)\]/),
    shadow: { light: floatShadow("light"), dark: floatShadow("dark") },
  };
}

function elevationTokens(): Tree {
  const named: readonly (keyof Omit<ShadowSet, "elevation">)[] = [
    "card",
    "popover",
    "control",
    "field",
    "selected",
  ];
  const float = floatingRecipe();
  return Object.fromEntries(
    THEMES.map((t) => [
      t,
      {
        ...Object.fromEntries(shadows[t].elevation.map((v, n) => [`elevation-${n}`, v])),
        ...Object.fromEntries(named.map((k) => [k, resolveVars(shadows[t][k], t)])),
        float: float.shadow[t],
      },
    ]),
  );
}

/** Looks up a dot path; throws on a broken reference so a stale recipe fails generation. */
function at(tree: Tree, path: string): Scalar | Tree {
  let node: Scalar | Tree = tree;
  for (const part of path.split(".")) {
    if (typeof node !== "object" || !(part in node)) {
      throw new Error(`DESIGN.md component references missing token {${path}}`);
    }
    node = node[part] as Scalar | Tree;
  }
  return node;
}

function componentTokens(tokens: Tree): Tree {
  const ref = (path: string) => {
    at(tokens, path);
    return `{${path}}`;
  };
  const c = (name: ColorToken) =>
    ref(colors.dark[name] === colors.light[name] ? `colors.${name}` : `colors.dark.${name}`);
  const value = (path: string) => at(tokens, path) as string;
  // The linter resolves references only into spec keys, so extension values (shadows) are inlined.
  const shadow = (name: string) => value(`elevation.dark.${name}`);
  const mix = (name: ColorToken, pct: number) =>
    `color-mix(in srgb, ${colors.dark[name]} ${pct}%, transparent)`;
  const float = floatingRecipe();
  const control = (h: keyof typeof controlHeight, pad: string) => ({
    height: ref(`spacing.control-height.${h}`),
    padding: ref(`spacing.${pad}`),
    rounded: ref("rounded.control"),
  });
  const states = Object.fromEntries(
    BLOCK_STATES.map((s) => [
      `status-dot-${STATE_TOKEN[s].replace("state-", "")}`,
      { backgroundColor: c(STATE_TOKEN[s]), size: "10px", shape: STATE_SHAPE[s] },
    ]),
  );
  return {
    "button-primary": {
      backgroundColor: c("primary"),
      textColor: c("primary-fg"),
      typography: ref("typography.control"),
      ...control("md", "2-5"),
    },
    "button-primary-hover": { backgroundColor: mix("primary", 85) },
    "button-run": {
      backgroundColor: c("run"),
      textColor: c("run-fg"),
      typography: ref("typography.control"),
      ...control("md", "2-5"),
    },
    "button-run-hover": { backgroundColor: c("run-hover") },
    "button-secondary": {
      backgroundColor: c("control"),
      textColor: c("text"),
      typography: ref("typography.control"),
      ...control("md", "2-5"),
      boxShadow: shadow("control"),
    },
    "button-secondary-hover": { backgroundColor: c("control-hover") },
    "button-ghost": {
      backgroundColor: "transparent",
      textColor: c("text-muted"),
      typography: ref("typography.control"),
      ...control("md", "2-5"),
    },
    "button-ghost-hover": { backgroundColor: c("hover"), textColor: c("text") },
    "button-danger": {
      backgroundColor: c("danger-soft"),
      textColor: c("danger"),
      typography: ref("typography.control"),
      ...control("md", "2-5"),
    },
    "button-danger-hover": { backgroundColor: mix("danger", 20) },
    "button-sm": { ...control("sm", "2"), typography: ref("typography.text-12") },
    "button-lg": { ...control("lg", "3") },
    input: {
      backgroundColor: c("control"),
      textColor: c("text"),
      placeholderColor: c("text-faint"),
      typography: ref("typography.text-13"),
      ...control("md", "2"),
      boxShadow: shadow("field"),
    },
    "input-mono": { typography: ref("typography.value") },
    "input-readonly": {
      backgroundColor: c("surface-2"),
      textColor: c("text"),
      ...control("md", "2"),
      boxShadow: `inset 0 0 0 1px ${value("colors.dark.line")}`,
    },
    "focus-ring": { outlineColor: c("accent"), outlineWidth: "2px", outlineOffset: "1px" },
    "selection-row": { backgroundColor: c("accent-soft"), textColor: c("accent-ink") },
    panel: {
      backgroundColor: c("surface-1"),
      textColor: c("text"),
      rounded: ref("rounded.panel"),
      boxShadow: shadow("card"),
    },
    "panel-header": {
      height: "36px",
      typography: ref("typography.title"),
      padding: ref("spacing.3"),
      borderBottom: `1px solid ${value("colors.dark.line")}`,
    },
    "panel-section": {
      height: ref("spacing.control-height.header"),
      typography: ref("typography.control"),
    },
    "property-label": { typography: ref("typography.label"), textColor: c("text-muted") },
    stage: { backgroundColor: c("bg"), rounded: ref("rounded.stage") },
    canvas: { backgroundColor: c("canvas") },
    popover: {
      backgroundColor: c("popover"),
      textColor: c("text"),
      rounded: ref("rounded.panel"),
      boxShadow: shadow("popover"),
    },
    dialog: {
      backgroundColor: c("surface-1"),
      rounded: ref("rounded.panel"),
      boxShadow: shadow("elevation-6"),
    },
    "floating-surface": {
      backgroundColor: `color-mix(in srgb, ${colors.dark.bg} ${float.fill}%, transparent)`,
      backdropFilter: `blur(${float.blur})`,
      boxShadow: shadow("float"),
    },
    dock: { rounded: ref("rounded.full"), padding: ref("spacing.1"), theme: "dark" },
    "dock-button": {
      size: ref("spacing.control-height.md"),
      rounded: ref("rounded.full"),
      textColor: c("text-muted"),
    },
    "dock-button-hover": { backgroundColor: c("hover"), textColor: c("text") },
    "dock-button-active": { backgroundColor: c("selected"), textColor: c("text") },
    "floating-pill": { rounded: ref("rounded.full"), typography: ref("typography.text-12") },
    "floating-card": { rounded: ref("rounded.xl") },
    "tabs-list": {
      backgroundColor: c("raised"),
      height: ref("spacing.control-height.md"),
      rounded: ref("rounded.control"),
      padding: "3px",
    },
    tab: {
      textColor: c("text-muted"),
      typography: ref("typography.control"),
      height: ref("spacing.control-height.sm"),
      rounded: ref("rounded.chip"),
      padding: ref("spacing.2-5"),
    },
    "tab-active": {
      backgroundColor: c("selected"),
      textColor: c("text"),
      boxShadow: shadow("selected"),
    },
    "kpi-stat": { gap: ref("spacing.1") },
    "kpi-stat-label": { typography: ref("typography.label"), textColor: c("text-muted") },
    "kpi-stat-value": { typography: ref("typography.kpi-lg"), textColor: c("text") },
    "kpi-stat-unit": { typography: ref("typography.label"), textColor: c("text-faint") },
    "kpi-stat-detail": { typography: ref("typography.text-11"), textColor: c("text-faint") },
    meter: { backgroundColor: c("surface-3"), rounded: ref("rounded.meter") },
    "meter-fill": { backgroundColor: c("text") },
    ...states,
    "colour-by-sequential": {
      backgroundImage: rampGradient("sequential"),
      use: "ordered values: utilization, WIP, flow, constraint share",
    },
    "colour-by-diverging": {
      backgroundImage: rampGradient("diverging"),
      use: "scenario differences: blue better, orange worse, grey not significant",
    },
    "colour-by-cell": {
      backgroundColor: `color-mix(in srgb, ${RAMPS.sequential[3]} ${Math.round(CELL_TINT_ALPHA * 100)}%, transparent)`,
      textColor: c("text"),
    },
    "colour-by-empty": {
      backgroundColor: c(HATCH.base),
      backgroundImage: `repeating-linear-gradient(135deg, ${colors.dark[HATCH.stripe]} 0 2px, transparent 2px 6px)`,
    },
  };
}

export const DESIGN_DESCRIPTION =
  "A dark graphite discrete-event simulation workbench with the panel layout desktop DES modellers expect. Zinc surfaces step from canvas to card to control; hairlines structure dense data. Primary actions are monochrome, green is reserved for Run, and one violet accent marks focus and selection. Colour carries data through two colour-vision-safe ramps and seven shape-coded block states. Inter for UI, JetBrains Mono with tabular figures for values. Calm by default: panels are summoned, not always shown.";

/** The whole token tree, in the spec's key order. */
export function designTokens(): Tree {
  const base: Tree = {
    version: "alpha",
    name: "Torvel",
    description: DESIGN_DESCRIPTION,
    colors: colorTokens(),
    typography: typographyTokens(),
    rounded: {
      ...Object.fromEntries(Object.entries(radii).map(([k, v]) => [k, px(v)])),
      xl: px(radii.panel + 4),
      full: "9999px",
    },
    spacing: spacingTokens(),
    elevation: elevationTokens(),
    motion: {
      hover: { duration: `${duration.ui}ms`, timingFunction: ease.out },
      panel: { duration: `${duration.panel}ms`, timingFunction: ease.out },
    },
  };
  return { ...base, components: componentTokens(base) };
}

const PLAIN_KEY = /^[A-Za-z_][\w-]*$/;

/** A YAML emitter for nested maps of strings and numbers: every string double-quoted. */
export function toYaml(tree: Tree, indent = ""): string {
  return Object.entries(tree)
    .map(([k, v]) => {
      const key = PLAIN_KEY.test(k) ? k : JSON.stringify(k);
      if (typeof v === "object") return `${indent}${key}:\n${toYaml(v, `${indent}  `)}`;
      return `${indent}${key}: ${typeof v === "number" ? v : JSON.stringify(v)}`;
    })
    .join("\n");
}

const NOTICE =
  "# Generated from packages/ui/src/tokens.ts by `pnpm gen:design-md`. Do not edit this block.";

export function renderFrontmatter(): string {
  return `---\n${NOTICE}\n${toYaml(designTokens())}\n---\n`;
}

/** The document's prose without any frontmatter. */
export function bodyOf(doc: string): string {
  const m = doc.match(/^---\n[\s\S]*?\n---\n\n?/);
  return m ? doc.slice(m[0].length) : doc;
}

/** The document with its frontmatter regenerated and its prose untouched. */
export function renderDesignMd(doc: string): string {
  return `${renderFrontmatter()}\n${bodyOf(doc)}`;
}

/** The TypeScript module the command registry serves as `design.get`. */
export function renderDesignModule(doc: string): string {
  return `// Generated from docs/DESIGN.md by \`pnpm gen:design-md\`. Do not edit.\nexport const DESIGN_MD: string = ${JSON.stringify(doc)};\nexport const DESIGN_TOKENS: Readonly<Record<string, unknown>> = ${JSON.stringify(designTokens())};\n`;
}
