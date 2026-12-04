/**
 * The values a rendered element may use, per theme. Colours, shadows, radii, the type scale and
 * the spacing scale come from tokens.ts (the source of truth); the DESIGN.md frontmatter adds
 * what only the component recipes declare (font weights, the `xl` radius, literal paddings and
 * the `color-mix(… N%, transparent)` alpha steps). `pnpm check:design-md` keeps the two in sync.
 */
import { CELL_TINT_ALPHA, RAMP_INK, RAMPS, sampleRamp } from "../../src/ramps.ts";
import {
  type ColorToken,
  colors,
  fontSize,
  radii,
  shadows,
  space,
  type ThemeName,
} from "../../src/tokens.ts";
import { parseColour, type Rgba } from "./colour.ts";

export interface NamedColour {
  readonly name: string;
  readonly rgba: Rgba;
}

export interface ShadowLayer {
  readonly inset: boolean;
  readonly x: number;
  readonly y: number;
  readonly blur: number;
  readonly spread: number;
  readonly rgba: Rgba;
}

export interface NamedShadow {
  readonly name: string;
  readonly layers: readonly ShadowLayer[];
}

export interface NamedLength {
  readonly name: string;
  readonly px: number;
}

export interface TokenSet {
  readonly theme: ThemeName;
  /** Every colour token of the theme. */
  readonly colours: readonly NamedColour[];
  /** Opacities the tokens declare; an opaque token at one of these is an allowed variant. */
  readonly alphas: readonly number[];
  /** The three border strengths. */
  readonly borders: readonly NamedColour[];
  /** accent, accent-soft, accent-ink: reserved for focus, selection and the active tool. */
  readonly accent: readonly NamedColour[];
  /** run, run-hover, run-fg: reserved for the Run control. */
  readonly run: readonly NamedColour[];
  /** Samples along the sequential and diverging ramps (data colours). */
  readonly ramp: readonly Rgba[];
  readonly shadows: readonly NamedShadow[];
  readonly radii: readonly NamedLength[];
  readonly fontSizes: readonly number[];
  readonly fontWeights: readonly number[];
  /** Spacing scale steps; any multiple of 4 is also on the grid. */
  readonly spacing: readonly number[];
}

const must = (css: string): Rgba => {
  const c = parseColour(css);
  if (!c) throw new Error(`token colour not parseable: ${css}`);
  return c;
};

/** Splits a CSS list on top-level commas (not those inside `rgb(…)`). */
export function splitTopLevel(list: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < list.length; i++) {
    const ch = list[i];
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    else if (ch === "," && depth === 0) {
      out.push(list.slice(start, i).trim());
      start = i + 1;
    }
  }
  const last = list.slice(start).trim();
  if (last) out.push(last);
  return out;
}

/**
 * Parses one `box-shadow` value, in either order Chrome or tokens.ts writes it (colour first or
 * last). Layers that paint nothing (fully transparent, zero size) are dropped: Tailwind's ring
 * and inset placeholders compute to `rgba(0, 0, 0, 0) 0px 0px 0px 0px`.
 */
export function parseShadow(css: string): ShadowLayer[] | null {
  const s = css.trim();
  if (s === "" || s === "none") return [];
  const layers: ShadowLayer[] = [];
  for (const part of splitTopLevel(s)) {
    const colourMatch =
      /(rgba?\([^)]*\)|color\([^)]*\)|oklab\([^)]*\)|oklch\([^)]*\)|#[0-9a-f]{3,8}\b|transparent)/i.exec(
        part,
      );
    const rgba = colourMatch ? parseColour(colourMatch[1] ?? "") : [0, 0, 0, 1];
    if (!rgba) return null;
    const rest = colourMatch ? part.replace(colourMatch[0], " ") : part;
    const inset = /\binset\b/.test(rest);
    const lengths = rest
      .replace(/\binset\b/, " ")
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map((v) => Number.parseFloat(v));
    if (lengths.some((n) => Number.isNaN(n)) || lengths.length < 2) return null;
    const [x = 0, y = 0, blur = 0, spread = 0] = lengths;
    if (rgba[3] === 0) continue;
    if (x === 0 && y === 0 && blur === 0 && spread === 0) continue;
    layers.push({ inset, x, y, blur, spread, rgba: rgba as Rgba });
  }
  return layers;
}

/** The frontmatter block of DESIGN.md (between the first two `---` lines). */
const frontmatter = (designMd: string) => /^---\n([\s\S]*?)\n---/.exec(designMd)?.[1] ?? "";

/** Lines of one top-level YAML section, e.g. `rounded:` … up to the next top-level key. */
function section(fm: string, key: string): string {
  const m = new RegExp(`^${key}:\\n((?:[ ].*\\n?)*)`, "m").exec(fm);
  return m?.[1] ?? "";
}

/** What only the DESIGN.md frontmatter declares (component recipes and typography roles). */
export function designMdExtras(designMd: string): {
  fontWeights: number[];
  radii: NamedLength[];
  paddings: number[];
  mixAlphas: number[];
} {
  const fm = frontmatter(designMd);
  const fontWeights = [...section(fm, "typography").matchAll(/fontWeight: (\d+)/g)].map((m) =>
    Number(m[1]),
  );
  const radii = [...section(fm, "rounded").matchAll(/^\s+([\w-]+): "(\d+(?:\.\d+)?)px"/gm)].map(
    (m) => ({ name: `rounded.${m[1]}`, px: Number(m[2]) }),
  );
  const paddings = [...section(fm, "components").matchAll(/padding: "(\d+(?:\.\d+)?)px"/g)].map(
    (m) => Number(m[1]),
  );
  const mixAlphas = [
    ...fm.matchAll(/color-mix\(in srgb, #[0-9a-f]{6} (\d+)%, transparent\)/gi),
  ].map((m) => Number(m[1]) / 100);
  return {
    fontWeights: [...new Set(fontWeights)].sort((a, b) => a - b),
    radii,
    paddings: [...new Set(paddings)],
    mixAlphas: [...new Set(mixAlphas)],
  };
}

const uniqSorted = (xs: readonly number[]) =>
  [...new Set(xs.map((x) => Number(x.toFixed(4))))].sort((a, b) => a - b);

/** Builds the allowed set for `theme` from tokens.ts and the text of DESIGN.md. */
export function buildTokenSet(theme: ThemeName, designMd: string): TokenSet {
  const extras = designMdExtras(designMd);
  const palette = colors[theme];
  const named = (Object.keys(palette) as ColorToken[]).map((name) => ({
    name,
    rgba: must(palette[name]),
  }));
  const pick = (names: readonly ColorToken[]) =>
    named.filter((c) => names.includes(c.name as ColorToken));
  const alphas = uniqSorted([
    ...named.map((c) => c.rgba[3]).filter((a) => a < 1),
    ...extras.mixAlphas,
    CELL_TINT_ALPHA,
  ]);
  const ramp: Rgba[] = [];
  for (const kind of Object.keys(RAMPS) as (keyof typeof RAMPS)[])
    for (let i = 0; i <= 64; i++) ramp.push(must(sampleRamp(kind, i / 64)));
  for (const ink of Object.values(RAMP_INK)) ramp.push(must(ink));

  const sh = shadows[theme];
  const lineControl = palette["line-control"];
  const shadowList: [string, string][] = [
    ...sh.elevation.map((v, n): [string, string] => [`elevation-${n}`, v]),
    ["card-shadow", sh.card],
    ["popover-shadow", sh.popover],
    ["float-shadow", sh.float],
    ["control-shadow", sh.control],
    ["field-shadow", sh.field.replaceAll("var(--line-control)", lineControl)],
    ["selected-shadow", sh.selected],
  ];
  const namedShadows = shadowList.map(([name, css]) => {
    const layers = parseShadow(css);
    if (!layers) throw new Error(`token shadow not parseable: ${name}`);
    return { name, layers };
  });

  return {
    theme,
    colours: named,
    alphas,
    borders: pick(["line", "line-strong", "line-control"]),
    accent: pick(["accent", "accent-soft", "accent-ink"]),
    run: pick(["run", "run-hover", "run-fg"]),
    ramp,
    shadows: namedShadows,
    radii: [
      { name: "none", px: 0 },
      ...Object.entries(radii).map(([name, px]) => ({ name: `radius.${name}`, px })),
      ...extras.radii.filter((r) => !Object.values(radii).includes(r.px as never)),
    ],
    fontSizes: Object.values(fontSize).map((f) => f.size),
    fontWeights: extras.fontWeights,
    spacing: uniqSorted([...Object.values(space), ...extras.paddings]),
  };
}
