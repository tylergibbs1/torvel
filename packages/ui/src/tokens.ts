/**
 * Single source of design tokens (docs/DESIGN.md). `tokens.css` is generated from this file
 * (`node packages/ui/scripts/gen-tokens.ts`) and a test fails if it is stale. Tailwind's
 * theme in styles.css maps utilities onto these CSS variables.
 */

export type ThemeName = "dark" | "light";

const dark = {
  bg: "#0b0b0c",
  "surface-1": "#111113",
  "surface-2": "#17171a",
  "surface-3": "#1e1e22",
  line: "rgb(255 255 255 / 0.07)",
  "line-strong": "rgb(255 255 255 / 0.12)",
  /** Boundary of a control a user must find (field frame, unchecked switch): 3:1 on every surface. */
  "line-control": "#6c6c74",
  text: "#ededef",
  "text-muted": "#9a9aa2",
  "text-faint": "#86868e",
  /** Fill: primary button, selection ring, focus outline, the "now" playhead. Not for text. */
  brand: "#ff6b2c",
  "brand-fg": "#160700",
  "brand-soft": "rgb(255 107 44 / 0.14)",
  /** The accent as text (links, "active", values on brand-soft). */
  "brand-text": "#ff6b2c",
  run: "#2fbf71",
  "run-hover": "#38cf7d",
  "run-fg": "#03140a",
  /** Text roles. State colours below are tuned for 6 px dots and bars, not for text. */
  danger: "#ff5c7a",
  "danger-soft": "rgb(255 92 122 / 0.14)",
  success: "#4ade80",
  warning: "#f5b83d",
  hover: "rgb(255 255 255 / 0.045)",
  active: "rgb(255 255 255 / 0.08)",
  scrim: "rgb(0 0 0 / 0.45)",
  "grid-dot": "rgb(255 255 255 / 0.09)",
  "grid-minor": "rgb(255 255 255 / 0.035)",
  "grid-major": "rgb(255 255 255 / 0.08)",
  /** Block states: dots, bars and meter ticks only. Always paired with a shape (StatusDot). */
  "state-busy": "#4ade80",
  "state-idle": "#6c6c74",
  "state-blocked": "#f5b83d",
  "state-starved": "#60a5fa",
  "state-down": "#ff5c7a",
  "state-setup": "#c4b5fd",
  "state-off-shift": "#a1a1aa",
  /** Scenario identity in charts: baseline neutral, then hues kept clear of every state and brand. */
  "series-1": "#9a9aa2",
  "series-2": "#2dd4bf",
  "series-3": "#e879f9",
  "series-4": "#ededef",
} as const;

export type ColorToken = keyof typeof dark;

const light: Record<ColorToken, string> = {
  bg: "#f4f4f2",
  "surface-1": "#fafaf9",
  "surface-2": "#f2f2f0",
  "surface-3": "#e8e8e5",
  line: "rgb(17 17 19 / 0.08)",
  "line-strong": "rgb(17 17 19 / 0.14)",
  "line-control": "#808088",
  text: "#111113",
  "text-muted": "#4b4b52",
  "text-faint": "#66666e",
  brand: "#cf4802",
  "brand-fg": "#ffffff",
  "brand-soft": "rgb(207 72 2 / 0.12)",
  "brand-text": "#af3c03",
  run: "#15803d",
  "run-hover": "#166534",
  "run-fg": "#ffffff",
  danger: "#9f1239",
  "danger-soft": "rgb(159 18 57 / 0.1)",
  success: "#166534",
  warning: "#8a5300",
  hover: "rgb(17 17 19 / 0.04)",
  active: "rgb(17 17 19 / 0.07)",
  scrim: "rgb(17 17 19 / 0.25)",
  "grid-dot": "rgb(17 17 19 / 0.14)",
  "grid-minor": "rgb(17 17 19 / 0.045)",
  "grid-major": "rgb(17 17 19 / 0.1)",
  "state-busy": "#15803d",
  "state-idle": "#808088",
  "state-blocked": "#a16207",
  "state-starved": "#1d4ed8",
  "state-down": "#e11d48",
  "state-setup": "#8b5cf6",
  "state-off-shift": "#52525b",
  "series-1": "#4b4b52",
  "series-2": "#0891b2",
  "series-3": "#a21caf",
  "series-4": "#111113",
};

export const colors: Readonly<Record<ThemeName, Readonly<Record<ColorToken, string>>>> = {
  dark,
  light,
};

/** Shadows for floating layers only (popovers, menus, palette). */
export const shadows: Readonly<Record<ThemeName, { float: string }>> = {
  dark: {
    float:
      "0 0 0 1px rgb(255 255 255 / 0.06), 0 12px 32px -8px rgb(0 0 0 / 0.6), 0 4px 12px -4px rgb(0 0 0 / 0.5)",
  },
  light: {
    float:
      "0 0 0 1px rgb(17 17 19 / 0.08), 0 12px 32px -8px rgb(17 17 19 / 0.18), 0 4px 12px -4px rgb(17 17 19 / 0.1)",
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
export const radii = { meter: 2, chip: 4, control: 6, panel: 8 } as const;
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
    const lines = Object.entries(colors[theme]).map(([k, v]) => `  --${k}: ${v};`);
    lines.push(`  --shadow-float-value: ${shadows[theme].float};`);
    return `${selector} {\n  color-scheme: ${theme};\n${lines.join("\n")}\n}\n`;
  };
  // The type scale is emitted here, not hand-written in styles.css, so a `text-N` utility exists
  // exactly when `fontSize` has that step.
  const type = Object.entries(fontSize).flatMap(([k, f]) => [
    `  --text-${k}: ${f.size}px;`,
    `  --text-${k}--line-height: ${f.line}px;`,
    ...(f.tracking ? [`  --text-${k}--letter-spacing: ${f.tracking}em;`] : []),
  ]);
  return `/* Generated from tokens.ts by scripts/gen-tokens.ts. Do not edit. */\n\n${block(':root,\n[data-theme="dark"]', "dark")}\n${block('[data-theme="light"]', "light")}\n@theme {\n${type.join("\n")}\n}\n`;
}
