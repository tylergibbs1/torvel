/**
 * Single source of design tokens (docs/DESIGN.md). `tokens.css` is generated from this file
 * (`node packages/ui/scripts/gen-tokens.ts`) and a test fails if it is stale. Tailwind's
 * theme in styles.css maps utilities onto these CSS variables.
 */

export type ThemeName = "dark" | "light";

/*
 * Graphite identity (adopted from Pascal editor, MIT; see THIRD-PARTY-NOTICES.md): zinc surfaces,
 * a monochrome primary and one violet accent. Values that differ from Pascal's do so to hold
 * WCAG AA (text 4.5:1, field frames and glyphs 3:1); tokens.test.ts measures every pairing.
 */
const dark = {
  /** Behind everything: panels sit on it as cards. */
  canvas: "#09090b",
  /** The stage (centre workspace) and other page-level fills. */
  bg: "#111113",
  /** Card: panels, dialogs. */
  "surface-1": "#18181b",
  /** Neutral fills inside a card (table header, read-only frame, tile). */
  "surface-2": "#1f1f23",
  /** Stronger neutral fill (key caps, unlit meter cells, chips). */
  "surface-3": "#27272b",
  popover: "#161618",
  /** Track behind a segmented control or tab list; hovered row. */
  raised: "#232327",
  /** Fill of buttons, inputs and selects. */
  control: "#232327",
  /** The chosen segment, lifted off its raised track. */
  selected: "#33333a",
  line: "rgb(255 255 255 / 0.07)",
  "line-strong": "rgb(255 255 255 / 0.12)",
  /** Boundary of a control a user must find (field frame, unchecked switch): 3:1 on every surface. */
  "line-control": "#74747e",
  text: "#fafafa",
  "text-muted": "#a1a1aa",
  "text-faint": "#91919b",
  /** Monochrome primary action: foreground-filled. */
  primary: "#fafafa",
  "primary-fg": "#09090b",
  /** Violet accent as a fill or ring: focus, selection, active tool, the "now" playhead. Never behind text. */
  accent: "#8b5cf6",
  /** Icon on an accent fill (a checked box). Non-text only: text on the accent fill does not reach 4.5:1. */
  "accent-fg": "#ffffff",
  /** Selection tint (selected tree row, canvas marquee, override chip). */
  "accent-soft": "rgb(139 92 246 / 0.16)",
  /** The accent as text, on any surface and on accent-soft. */
  "accent-ink": "#c4b5fd",
  run: "#2fbf71",
  "run-hover": "#38cf7d",
  "run-fg": "#03140a",
  /** Text roles. State colours below are tuned for 6 px dots and bars, not for text. */
  danger: "#fc9292",
  "danger-soft": "rgb(252 146 146 / 0.14)",
  success: "#4ade80",
  warning: "#fbbf24",
  hover: "rgb(255 255 255 / 0.05)",
  active: "rgb(255 255 255 / 0.08)",
  scrim: "rgb(0 0 0 / 0.5)",
  "grid-dot": "rgb(255 255 255 / 0.09)",
  "grid-minor": "rgb(255 255 255 / 0.035)",
  "grid-major": "rgb(255 255 255 / 0.08)",
  /** Block states: dots, bars and meter ticks only. Always paired with a shape (StatusDot). */
  "state-busy": "#34d399",
  "state-idle": "#71717a",
  "state-blocked": "#fbbf24",
  "state-starved": "#7dd3fc",
  "state-down": "#f87171",
  "state-setup": "#f472b6",
  "state-off-shift": "#a1a1aa",
  /** Scenario identity in charts: baseline neutral, then hues kept clear of every state and the accent. */
  "series-1": "#a1a1aa",
  "series-2": "#a3e635",
  "series-3": "#f0abfc",
  "series-4": "#fafafa",
} as const;

export type ColorToken = keyof typeof dark;

const light: Record<ColorToken, string> = {
  canvas: "#f6f6f7",
  bg: "#ffffff",
  "surface-1": "#ffffff",
  "surface-2": "#f4f4f5",
  "surface-3": "#e9e9ec",
  popover: "#ffffff",
  raised: "#ececef",
  control: "#ffffff",
  selected: "#ffffff",
  line: "rgb(0 0 0 / 0.07)",
  "line-strong": "rgb(0 0 0 / 0.12)",
  "line-control": "#83838d",
  text: "#0b0b0d",
  "text-muted": "#52525b",
  "text-faint": "#62626c",
  primary: "#0b0b0d",
  "primary-fg": "#fafafa",
  accent: "#8b5cf6",
  "accent-fg": "#ffffff",
  "accent-soft": "rgb(139 92 246 / 0.12)",
  "accent-ink": "#6d28d9",
  run: "#15803d",
  "run-hover": "#166534",
  "run-fg": "#ffffff",
  danger: "#991b1b",
  "danger-soft": "rgb(153 27 27 / 0.1)",
  success: "#065f46",
  warning: "#92400e",
  hover: "rgb(0 0 0 / 0.04)",
  active: "rgb(0 0 0 / 0.06)",
  scrim: "rgb(9 9 11 / 0.3)",
  "grid-dot": "rgb(0 0 0 / 0.14)",
  "grid-minor": "rgb(0 0 0 / 0.045)",
  "grid-major": "rgb(0 0 0 / 0.1)",
  "state-busy": "#059669",
  "state-idle": "#83838d",
  "state-blocked": "#b45309",
  "state-starved": "#0369a1",
  "state-down": "#dc2626",
  "state-setup": "#db2777",
  "state-off-shift": "#52525b",
  "series-1": "#52525b",
  "series-2": "#4d7c0f",
  "series-3": "#a21caf",
  "series-4": "#0b0b0d",
};

export const colors: Readonly<Record<ThemeName, Readonly<Record<ColorToken, string>>>> = {
  dark,
  light,
};

/** Elevation steps: 0 is a hairline ring, 6 is a dialog. */
export const ELEVATIONS = [0, 1, 2, 3, 4, 5, 6] as const;
export type Elevation = (typeof ELEVATIONS)[number];

/** Pascal's diffusion layers: each one doubles the last (1, 3, 6, 12, 24, 48 px). */
const DIFFUSION = [1, 3, 6, 12, 24, 48] as const;
const layers = (n: Elevation, color: string) =>
  DIFFUSION.slice(0, n).map((d) => `0 ${d}px ${d}px -${d / 2}px ${color}`);

/**
 * Light: an ambient ring plus diffusion layers. Dark: raised surfaces catch light on their top
 * edge and rim (inset highlights that brighten with height) over a grounding drop stack.
 */
function elevation(theme: ThemeName, n: Elevation): string {
  if (theme === "light") {
    const c = "rgb(0 0 0 / 0.06)";
    return [`0 0 0 1px ${c}`, ...layers(n, c)].join(", ");
  }
  const hi = [0, 0.02, 0.05, 0.05, 0.08, 0.08, 0.11][n];
  const rim = [0.02, 0.02, 0.02, 0.04, 0.04, 0.06, 0.06][n];
  const ground = [0, 0, 0.12, 0.14, 0.16, 0.18, 0.2][n];
  return [
    ...(hi ? [`inset 0 1px 0 0 rgb(255 255 255 / ${hi})`] : []),
    `inset 0 0 0 1px rgb(255 255 255 / ${rim})`,
    ...(ground ? [`0 0 0 1px rgb(0 0 0 / ${ground})`] : []),
    ...layers(n, "rgb(0 0 0 / 0.18)"),
  ].join(", ");
}

export interface ShadowSet {
  /** elevation-0 … elevation-6. */
  readonly elevation: readonly string[];
  /** Panels and cards on the canvas. */
  readonly card: string;
  /** Popovers, menus, the command palette. Also floating chrome over canvases (`shadow-float`). */
  readonly popover: string;
  /** Buttons and selects on a control surface. */
  readonly control: string;
  /** Editable fields: the control shadow with a 3:1 frame, so a field is findable without its label. */
  readonly field: string;
  /** The chosen segment of a segmented control or tab list. */
  readonly selected: string;
}

export const shadows: Readonly<Record<ThemeName, ShadowSet>> = {
  dark: {
    elevation: ELEVATIONS.map((n) => elevation("dark", n)),
    card: "inset 0 1px 0 0 rgb(255 255 255 / 0.03), inset 0 0 0 1px rgb(255 255 255 / 0.05), 0 8px 20px -12px rgb(0 0 0 / 1)",
    popover: "0 0 0 1px rgb(255 255 255 / 0.1), 0 18px 40px -12px rgb(0 0 0 / 0.8)",
    control: "inset 0 1px 0 0 rgb(255 255 255 / 0.04)",
    field: "inset 0 0 0 1px var(--line-control)",
    selected: "0 2px 6px -2px rgb(0 0 0 / 1), inset 0 1px 0 rgb(255 255 255 / 0.07)",
  },
  light: {
    elevation: ELEVATIONS.map((n) => elevation("light", n)),
    card: "0 0 0 1px rgb(0 0 0 / 0.06), 0 1px 2px rgb(0 0 0 / 0.04), 0 8px 20px -12px rgb(0 0 0 / 0.14)",
    popover: "0 0 0 1px rgb(0 0 0 / 0.08), 0 18px 40px -12px rgb(0 0 0 / 0.22)",
    control: "inset 0 0 0 1px rgb(0 0 0 / 0.1), 0 1px 2px rgb(0 0 0 / 0.04)",
    field: "inset 0 0 0 1px var(--line-control), 0 1px 2px rgb(0 0 0 / 0.04)",
    selected: "0 1px 3px rgb(0 0 0 / 0.12), 0 0 0 1px rgb(0 0 0 / 0.04)",
  },
};

/** Matte-clay palette for the 3D view (three.js wants concrete colours, not CSS vars). */
export const scene: Readonly<
  Record<
    ThemeName,
    {
      background: string;
      sky: string;
      ground: string;
      floor: string;
      clay: string;
      clayShade: string;
      belt: string;
      grid: string;
      gridMajor: string;
      entity: string;
      marking: string;
    }
  >
> = {
  dark: {
    background: "#0b0b0c",
    sky: "#ffffff",
    ground: "#0f0f11",
    floor: "#18181b",
    clay: "#d8d5ce",
    clayShade: "#a9a6a0",
    belt: "#2a2a2f",
    grid: "#232327",
    gridMajor: "#34343a",
    entity: "#ff6b2c",
    marking: "#4a4a52",
  },
  light: {
    background: "#f4f4f2",
    sky: "#ffffff",
    ground: "#ecebe7",
    floor: "#f7f6f3",
    clay: "#fbfaf7",
    clayShade: "#d6d3cc",
    belt: "#4a4a50",
    grid: "#e2e0db",
    gridMajor: "#cfccc5",
    entity: "#cf4802",
    marking: "#bdbab3",
  },
};

/** 4px spacing grid. */
export const space = {
  0: 0,
  0.5: 2,
  1: 4,
  1.5: 6,
  2: 8,
  2.5: 10,
  3: 12,
  4: 16,
  5: 20,
  6: 24,
  8: 32,
  10: 40,
  12: 48,
} as const;
/** Pascal's 0.625rem scale: chips 6, controls 8, panels and cards 10, the stage's top-left corner 16. */
export const radii = { meter: 2, chip: 6, control: 8, panel: 10, stage: 16 } as const;
export const controlHeight = {
  xs: 20,
  sm: 24,
  md: 28,
  lg: 32,
  row: 28,
  header: 32,
  tabs: 36,
  toolbar: 44,
} as const;
/** DESIGN.md type scale. 11 px is the floor: there is no smaller step to reach for. */
export const fontSize = {
  11: { size: 11, line: 16, tracking: 0 },
  12: { size: 12, line: 16, tracking: 0 },
  13: { size: 13, line: 20, tracking: 0 },
  15: { size: 15, line: 20, tracking: 0 },
  20: { size: 20, line: 28, tracking: -0.01 },
  32: { size: 32, line: 36, tracking: -0.02 },
  56: { size: 56, line: 56, tracking: -0.03 },
} as const;
/** Fixed panel widths from DESIGN.md (left rail, properties, dock). */
export const panel = { left: 248, right: 320, dock: 220 } as const;

/** Reads a token's current value from the document (for canvas/chart libraries). */
export function cssVar(token: ColorToken): string {
  if (typeof document === "undefined") return colors.dark[token];
  return (
    getComputedStyle(document.documentElement).getPropertyValue(`--${token}`).trim() ||
    colors.dark[token]
  );
}

export function renderTokensCss(): string {
  const block = (selector: string, theme: ThemeName) => {
    const sh = shadows[theme];
    const lines = Object.entries(colors[theme]).map(([k, v]) => `  --${k}: ${v};`);
    lines.push(
      ...sh.elevation.map((v, n) => `  --elevation-${n}: ${v};`),
      `  --card-shadow: ${sh.card};`,
      `  --popover-shadow: ${sh.popover};`,
      `  --control-shadow: ${sh.control};`,
      `  --field-shadow: ${sh.field};`,
      `  --selected-shadow: ${sh.selected};`,
    );
    return `${selector} {\n  color-scheme: ${theme};\n${lines.join("\n")}\n}\n`;
  };
  // The type scale and radii are emitted here, not hand-written in styles.css, so a `text-N` or
  // `rounded-<name>` utility exists exactly when tokens.ts has that step.
  const type = Object.entries(fontSize).flatMap(([k, f]) => [
    `  --text-${k}: ${f.size}px;`,
    `  --text-${k}--line-height: ${f.line}px;`,
    ...(f.tracking ? [`  --text-${k}--letter-spacing: ${f.tracking}em;`] : []),
  ]);
  const radius = Object.entries(radii).map(([k, v]) => `  --radius-${k}: ${v}px;`);
  return `/* Generated from tokens.ts by scripts/gen-tokens.ts. Do not edit. */\n\n${block(':root,\n[data-theme="dark"]', "dark")}\n${block('[data-theme="light"]', "light")}\n@theme {\n${[...type, ...radius].join("\n")}\n}\n`;
}
