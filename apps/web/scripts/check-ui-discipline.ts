/**
 * UI discipline check for apps/web/src (docs/UI-ARCHITECTURE.md). Fails on:
 *  - raw interactive elements (<button>, <input>, <select>, <textarea>, <dialog>): use @torvel/ui
 *  - hex colours: use tokens (cssVar / Tailwind theme classes)
 *  - arbitrary px values in class names (e.g. w-[13px]): use the spacing scale or kit sizes
 *  - user-facing literals in JSX text or label-like attributes: use t() and en.json
 *  - state or accent fills used as text colour: use text-success / -warning / -danger / -accent-ink
 *  - `text-muted`: shadcn's `muted` is a surface (surface-2), so the class paints text nearly
 *    invisible; the muted text colour is `text-muted-foreground`
 *  - retired tokens (the orange `brand` family): an unknown colour class renders nothing, silently
 *    (state colours are tuned for 6 px glyphs, not for text; icons sized with size-* or drawn with <Icon> are fine)
 *  - hand-laid property rows in workspace/properties: a row is a kit Field (96 px label, one
 *    helper line, typed state); a switch only enables a section from its header (Section toggle)
 *  - violet, Run green or a state colour in the app chrome (toolbar, rail, ⌘K, dialogs): the
 *    chrome is graphite; violet comes only through kit focus and selection, green only through Run
 *  - in Results and Experiments (analysis views): colours read from the DOM (`cssVar`), which go
 *    stale on a theme switch; ramp sampling outside results/heat.ts, the one module that turns a
 *    judged comparison into a colour, so noise can never be coloured as signal; `fmtSigned`,
 *    which prints a difference without its unit; a difference judged on its own interval
 *    (`pairedDifference`, `ci.lower`/`ci.upper`) instead of within its Holm family; and the
 *    `sparkle` AI glyph
 *  - an expression parser of its own (`parse…Distribution/Duration/Expr`, a signature table):
 *    the language and its one parser live in @torvel/model
 *  - a wheel handler (`onWheel`, `addEventListener("wheel"`) in a file that does not map the
 *    event through `wheelIntent` / `FLOW_WHEEL` from workspace/canvas/wheel.ts: every canvas pans
 *    and zooms the same way (UI-ARCHITECTURE §11, shared controls)
 *  - a button whose text swaps with state (`t(`run.${x}`)`, `a ? t("x") : t("y")`): in a fixed
 *    width the longer label clips ("Resume" did), without one the button moves; use the kit
 *    `SwapLabel`, which reserves the widest
 *  - a focus ring other than the focus-ring token (`focus-visible:ring-*`), `transition-all`,
 *    Tailwind's default type and shadow scales and the `dark:` variant; these also run over every
 *    file in packages/ui/src, vendored shadcn components included
 * Usage: node apps/web/scripts/check-ui-discipline.ts [root]
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

export interface Violation {
  file: string;
  line: number;
  rule: string;
  text: string;
  use: string;
}

/**
 * A ban and what to write instead. `use` names the replacement (a component, token, helper or
 * file); scripts/check-ban-messages.ts fails a rule whose `use` names nothing concrete.
 */
export interface Rule {
  rule: string;
  re: RegExp;
  use: string;
}

/**
 * One focus ring: the base `:focus-visible` outline (the focus-ring token), or the `focus-ring-inset`
 * and `focus-ring-within` utilities. Box-shadow rings drew three geometries and hid invalid frames.
 */
export const KIT_RULES: readonly Rule[] = [
  {
    rule: "focus-ring",
    use: "the focus-ring token: the base :focus-visible outline, or the `focus-ring-inset` / `focus-ring-within` utilities (packages/ui/src/styles.css)",
    re: /focus-visible:ring-|focus-within:ring-/g,
  },
  {
    rule: "transition-all",
    use: "name the properties that change: `transition-colors`, `transition-opacity` or `transition-transform`",
    re: /\btransition-all\b/g,
  },
  /**
   * Tailwind's own type and shadow scales (14 px `text-sm`, `shadow-lg`) are off the token scale;
   * tokens.css clears them, so they would silently render the inherited size. Fail loudly instead.
   */
  {
    rule: "off-scale-type",
    use: "the token type scale in packages/ui/src/tokens.css: `text-11`, `text-12`, `text-13`, `text-15`, `text-20`, `text-32`, `text-56`",
    re: /(?<![\w-])text-(?:xs|sm|base|lg|[2-9]?xl|\[[\d.]+(?:px|r?em)\])(?![\w-])/g,
  },
  {
    rule: "off-scale-shadow",
    use: "the elevation tokens in packages/ui/src/styles.css: `shadow-control`, `shadow-card` or `shadow-elevation-<n>`",
    re: /(?<![\w-])shadow-(?:2xs|xs|sm|md|lg|xl|2xl)(?![\w-])/g,
  },
  /**
   * `dark:` matches every descendant of a dark root, including a nested light scope (kit specimens,
   * the always-dark dock inside a light app). Tokens already differ per theme: use them.
   */
  {
    rule: "dark-variant",
    use: "theme tokens (`bg-surface`, `text-foreground`, ...): they already differ per theme in packages/ui/src/tokens.css",
    re: /(?<![\w-])dark:(?=[\w[(&*!-])/g,
  },
];

export const RULES: readonly Rule[] = [
  ...KIT_RULES,
  {
    // Two parsers of one language drifted (they needed the same error fix twice). The editor
    // words the model parser's issues; it never parses expressions itself.
    rule: "own-expression-parser",
    use: "`parseDistributionExpr` / `parseDurationExpr` from @torvel/model (packages/model/src/expressions.ts), worded through `readDistribution` in apps/web/src/data/distribution.ts",
    re: /\b(?:function|const|let)\s+parse\w*(?:Distribution|Duration|Expr)\w*\b|"(?:triangular|uniform|exponential|lognormal|erlang|constant|empirical)\((?:min|mean|value|k|v1)\b/g,
  },
  {
    // The picture drew fleets along networks the engine ignored: two answers to one question.
    // The editor asks the model's router for the way, for the mover the object names.
    rule: "own-path-solver",
    use: "`router.way(mover, a, b)` from @torvel/model (packages/model/src/space/router.ts), the mover from `fleetMover(guidance)` or the pool's kind, as apps/web/src/workspace/three/motion/vehicles.ts does",
    re: /\b(?:function|const|let|class)\s+\w*(?:[Ss]hortest|[Dd]ijkstra|[Aa][Ss]tar|[Pp]athfind|[Vv]isibilityGraph)\w*|\.way\(\s*"|\b(?:FreeSpace|RoutingGraph|shortestRoute)\b/g,
  },
  {
    rule: "raw-element",
    use: "the kit component from @torvel/ui (packages/ui/src/index.ts): `<Button>`, `<Input>`, `<Select>`, `<Dialog>`, `<Table>`",
    re: /<(button|input|select|textarea|dialog|table|thead|tbody|tr|th|td)(?=[\s>]|$)/g,
  },
  {
    rule: "hex-colour",
    use: "a token: a Tailwind theme class (`bg-surface`, `text-foreground`) or `cssVar()` from packages/ui/src/tokens.ts",
    re: /(?<![\w&])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b(?![\w-])/g,
  },
  {
    rule: "arbitrary-px",
    use: "the spacing scale (`p-2`, `gap-3`) or a kit size from packages/ui/src/tokens.css",
    re: /\b[a-z-]+-\[[^\]\s]*\d+px[^\]\s]*\]/g,
  },
  {
    rule: "jsx-literal",
    use: "`t()` from apps/web/src/locales/t.ts with a key in apps/web/src/locales/en.json",
    re: /(?<![=-])>\s*[A-Za-z][A-Za-z ,.'’!?:;()-]*[a-z][A-Za-z ,.'’!?:;()-]*\s*</g,
  },
  {
    rule: "jsx-text-line",
    use: "`t()` from apps/web/src/locales/t.ts with a key in apps/web/src/locales/en.json",
    re: /^\s*(?!(?:return|const|let|await|throw|case|export|import|type|if|else|new|yield|typeof)\b)(?=[A-Z]|[a-z]+ )[A-Za-z][A-Za-z ,.'’!?:;()–—-]*[a-z.?!)]\s*$/g,
  },
  {
    rule: "fill-as-text",
    use: "the text colours `text-success`, `text-warning`, `text-danger` or `text-accent-ink`",
    re: /^(?!.*(?:\bsize-|<Icon\b)).*?(?<![\w-])(text-(?:busy|idle|blocked|starved|down|setup|off-shift|accent))(?![\w-])/g,
  },
  {
    rule: "surface-as-text",
    use: "`text-muted-foreground` (shadcn's `muted` is the surface-2 fill)",
    re: /(?<![\w-]|\(")text-muted(?![\w-])/g,
  },
  {
    rule: "retired-token",
    use: "`bg-accent` / `text-accent-ink` (the violet selection role) or a graphite surface token from packages/ui/src/tokens.css",
    re: /(?<![\w-])(?:[a-z-]+-)?brand(?:-(?:fg|soft|text))?(?![\w-])|var\(--brand[a-z-]*\)|\.brand\b/g,
  },
  {
    rule: "attr-literal",
    use: "`t()` from apps/web/src/locales/t.ts with a key in apps/web/src/locales/en.json",
    re: /\b(?:label|aria-label|title|placeholder|description|content|hint)="[A-Za-z][^"]*[a-z ][^"]*"/g,
  },
];

/**
 * In Properties every row is a kit `Field`. Hand-made label columns, labels, paragraphs and
 * switches are how rows drifted apart (docs/audits/states.md §2, tells 5 and 6).
 */
export const PROPERTY_ROW = {
  rule: "property-row",
  use: "the kit `<Field>` from packages/ui/src/Field.tsx; enable a section with the `<Section>` header toggle",
  re: /grid-cols-|<Label\b|<Switch\b|<p\b|justify-end|fieldFrame/g,
} satisfies Rule;
const PROPERTIES_DIR = /(^|\/)workspace\/properties\//;

/**
 * The app chrome may not colour anything violet, green or by block state itself (conformance-chrome
 * tell 2: the unsaved dot, the palette hover icon and the "No agents" shield). Focus, selection
 * and Run reach it only through kit components, which own those roles.
 */
export const CHROME_COLOUR = {
  rule: "chrome-colour",
  use: "graphite tokens in the chrome; violet and Run green come only through kit components (`<Pressable>`, `<Button>` in packages/ui/src)",
  re: /(?<![\w-])(?:[a-z-]+:)*(?:bg|text|fill|stroke|border|ring|outline)-(?:accent|busy|idle|blocked|starved|down|setup|off-shift|run)(?![\w-])|var\(--(?:accent|run|state-[a-z-]+)\)/g,
} satisfies Rule;
const CHROME_FILES =
  /(^|\/)workspace\/(Toolbar|LeftRail|CommandPalette|CommandButton|shortcuts|SettingsDialog|FittedDialog|Shell)\.tsx$/;

/**
 * Analysis views: every colour comes from the theme's tokens or from a judged comparison, and
 * every KPI number from the unit-carrying formatters in lib/quantity.ts.
 */
const ANALYSIS_DIR = /(^|\/)workspace\/(results|experiments)\//;
export const ANALYSIS_RULES: readonly Rule[] = [
  {
    rule: "analysis-dom-colour",
    use: "theme tokens, or `comparisonHeat()` / `tileFill()` from apps/web/src/workspace/results/heat.ts",
    re: /\bcssVar\(/g,
  },
  {
    rule: "analysis-unitless-difference",
    use: "`signedQuantity()` or `signedInterval()` from apps/web/src/lib/quantity.ts",
    re: /\bfmtSigned\(/g,
  },
  {
    rule: "analysis-ai-glyph",
    use: "an <Icon> whose name says the action (`play`, `check`, `report`) from packages/ui/src/icon-paths.ts",
    re: /["']sparkle["']/g,
  },
  // A difference is judged only within its Holm family (results/heat.ts `comparisons`, lib/stats
  // `objectiveReading`): one interval read on its own ignores how many scenarios were compared.
  {
    rule: "analysis-unjudged",
    use: "`comparisons()` from apps/web/src/workspace/results/heat.ts or `objectiveReading()` from apps/web/src/lib/stats.ts",
    re: /\b(?:pairedDifference|objectiveVerdict|judgeFamily)\(|\bci\.(?:lower|upper)\b/g,
  },
];
export const RAMP_SAMPLING = {
  rule: "analysis-raw-ramp",
  use: "`comparisonHeat()` / `tileFill()` from apps/web/src/workspace/results/heat.ts",
  re: /\b(?:sampleRamp|rampGradient)\(/g,
} satisfies Rule;
const RAMP_HOME = /(^|\/)workspace\/results\/heat\.ts$/;

function analysisRules(file: string, rules: readonly Rule[]) {
  if (rules !== RULES || !ANALYSIS_DIR.test(file)) return [];
  return RAMP_HOME.test(file) ? ANALYSIS_RULES : [...ANALYSIS_RULES, RAMP_SAMPLING];
}

/**
 * One wheel mapping for every canvas (UI-ARCHITECTURE §11). A file may listen for wheel events
 * only if it classifies them with the shared helper; a hand-rolled zoom drifts from the others.
 */
export const OWN_WHEEL = {
  rule: "own-wheel",
  use: "`wheelIntent()` / `FLOW_WHEEL` from apps/web/src/workspace/canvas/wheel.ts",
  re: /\bonWheel\b|addEventListener\(\s*["'`]wheel["'`]/g,
} satisfies Rule;
const WHEEL_HOME = /(^|\/)workspace\/canvas\/wheel\.ts$/;
const USES_SHARED_WHEEL = /\b(?:wheelIntent|FLOW_WHEEL)\b/;

/**
 * A button-like element whose children pick their text at run time. Read over the whole file,
 * since a button's children span lines; the opening tag may hold arrow functions (`=>`).
 */
export const SWAPPED_BUTTON_LABEL = {
  rule: "swapped-button-label",
  use: "`<SwapLabel labels={{...}} show={key} />` from packages/ui/src/SwapLabel.tsx, which reserves the widest label",
  re: /<(Button|Pressable|CommandTextButton)\b(?:=>|[^>])*>([\s\S]*?)<\/\1>/g,
} satisfies Rule;
/** Text children only: `{t(`…${x}`)}` or `{a ? t(…) : t(…)}`, not an attribute's `={…}`. */
const SWAPPED_TEXT = /(?<!=)\{\s*t\(\s*`[^`]*\$\{|(?<!=)\{[^{}=]*\?\s*t\([^)]*\)\s*:\s*t\(/;

function swappedButtonLabels(file: string, source: string): Violation[] {
  const out: Violation[] = [];
  for (const m of source.matchAll(SWAPPED_BUTTON_LABEL.re)) {
    const body = m[2] ?? "";
    const hit = SWAPPED_TEXT.exec(body);
    if (hit === null) continue;
    const at = (m.index ?? 0) + m[0].indexOf(body) + hit.index;
    const line = source.slice(0, at).split("\n").length;
    if (IGNORE.test(source.split("\n")[line - 2] ?? "")) continue;
    const { rule, use } = SWAPPED_BUTTON_LABEL;
    out.push({ file, line, rule, text: hit[0].trim(), use });
  }
  return out;
}

/** A line may opt out with `// ui-discipline-ignore: <reason>` on the line above. */
const IGNORE = /ui-discipline-ignore:\s*\S/;

export function checkSource(
  file: string,
  source: string,
  rules: readonly Rule[] = RULES,
): Violation[] {
  const lines = source.split("\n");
  const out: Violation[] =
    rules === RULES && file.endsWith(".tsx") ? swappedButtonLabels(file, source) : [];
  const ownWheel =
    rules === RULES && !WHEEL_HOME.test(file) && !USES_SHARED_WHEEL.test(source) ? [OWN_WHEEL] : [];
  lines.forEach((text, i) => {
    if (IGNORE.test(lines[i - 1] ?? "") || IGNORE.test(text)) return;
    const trimmed = text.trim();
    if (trimmed.startsWith("//") || trimmed.startsWith("*") || trimmed.startsWith("/*")) return;
    const active: readonly Rule[] = [
      ...rules,
      ...(PROPERTIES_DIR.test(file) ? [PROPERTY_ROW] : []),
      ...(CHROME_FILES.test(file) && rules === RULES ? [CHROME_COLOUR] : []),
      ...analysisRules(file, rules),
      ...ownWheel,
    ];
    for (const { rule, re, use } of active) {
      if (
        (rule === "jsx-literal" || rule === "jsx-text-line" || rule === "attr-literal") &&
        !file.endsWith(".tsx")
      )
        continue;
      for (const m of text.matchAll(re))
        out.push({ file, line: i + 1, rule, text: m[0].trim(), use });
    }
  });
  return out;
}

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return walk(p);
    return /\.(ts|tsx|css)$/.test(name) && !name.endsWith(".gen.ts") ? [p] : [];
  });
}

if (import.meta.main) {
  const root = process.argv[2] ?? join(import.meta.dirname, "..", "src");
  const kit = join(import.meta.dirname, "..", "..", "..", "packages", "ui", "src");
  const violations = [
    ...walk(root).flatMap((f) => checkSource(relative(process.cwd(), f), readFileSync(f, "utf8"))),
    ...walk(kit).flatMap((f) =>
      checkSource(relative(process.cwd(), f), readFileSync(f, "utf8"), KIT_RULES),
    ),
  ];
  for (const v of violations)
    console.log(`${v.file}:${v.line}  ${v.rule}  ${v.text}\n    use ${v.use}`);
  if (violations.length) {
    console.error(`\n${violations.length} UI discipline violations`);
    process.exit(1);
  }
  console.log("UI discipline: clean");
}
