import { colors, type ThemeName } from "./tokens.ts";

/**
 * Scene themes for the Layout and 3D canvases, as data (structure and values adapted from
 * Pascal editor's `scene-themes.ts`, MIT). A theme sets the backdrop, a hemisphere sky/ground
 * light, a shadow-casting key light and a soft fill, the exposure used with ACES tone mapping,
 * and one matte clay tint per surface role. Colour that carries meaning (block state, selection)
 * is never a clay tint: it lives on indicator lights, entity tokens and outlines.
 */
export type SurfaceRole = "machine" | "machineShade" | "conveyor" | "floor" | "area" | "operator";

export interface SceneLight {
  readonly position: readonly [number, number, number];
  readonly color: string;
  readonly intensity: number;
}

export interface SceneTheme {
  readonly appearance: ThemeName;
  /** Backdrop behind the floor; also the fog colour. */
  readonly background: string;
  /** Ground plane outside the floor. */
  readonly ground: string;
  readonly hemi: { readonly sky: string; readonly ground: string; readonly intensity: number };
  readonly key: SceneLight;
  readonly fill: SceneLight;
  /** Tone-mapping exposure (ACES filmic). */
  readonly exposure: number;
  /** Matte clay albedo per role; every tint stays at or below 0.83 so nothing glows white. */
  readonly clay: Readonly<Record<SurfaceRole, string>>;
  readonly grid: { readonly minor: string; readonly major: string; readonly cursor: string };
  /**
   * Selection: visible edge, and the edge drawn through whatever covers it (the violet accent,
   * the selection colour). Hover: cyan, pulsing, and the same cyan dimmed toward the backdrop
   * where it is covered.
   */
  readonly outline: {
    readonly selected: string;
    readonly occluded: string;
    readonly hover: string;
    readonly hoverOccluded: string;
  };
  /**
   * Entity tokens (parts travelling through the line), the same colours the flowchart draws
   * them in: `text` for a part, the blocked amber for one sent to rework. Never the violet
   * accent, which means selection and focus only (scene-themes.test.ts holds them apart).
   */
  readonly entity: { readonly normal: string; readonly rework: string };
  /**
   * What Layout draws for people and vehicles: walls and roads in clay, each kind of pedestrian
   * area in its own muted hue (drawn translucent), walkers and vehicles as tokens, and signal
   * heads in the state colours a traffic light already means.
   */
  readonly movement: {
    readonly wall: string;
    readonly road: string;
    readonly roadEdge: string;
    readonly area: Readonly<Record<MovementAreaRole, string>>;
    readonly walker: string;
    readonly vehicle: string;
    readonly signal: { readonly green: string; readonly amber: string; readonly red: string };
  };
  /**
   * Space markup: aisles and lifts of a network, the slab of an upper level, and each kind of
   * semantic area in its own muted hue (drawn translucent).
   */
  readonly space: {
    readonly aisle: string;
    readonly aisleEdge: string;
    readonly lift: string;
    readonly slab: string;
    /** A conveyor belt's running surface and the frame along its sides. */
    readonly belt: string;
    readonly beltFrame: string;
    readonly area: Readonly<Record<SpaceAreaRole, string>>;
    /** How strongly an area rule tints the floor under it. */
    readonly areaOpacity: number;
  };
  /**
   * Rail yards: the ballast bed and the rails on it, the marker at a switch, and trains (the
   * locomotive, a car, and the load a car carries). Signal lamps use `movement.signal`.
   */
  readonly rail: {
    readonly ballast: string;
    readonly rail: string;
    readonly switch: string;
    readonly loco: string;
    readonly car: string;
    readonly load: string;
  };
}

/** Pedestrian area kinds and walker sources, each tinted apart on the floor. */
export type MovementAreaRole = "goal" | "exit" | "wait" | "service" | "source";

/** Semantic area rules, each tinted apart on the floor. */
export type SpaceAreaRole = "noGo" | "speedLimit" | "service" | "parking" | "zone";

/** `a` moved `t` (0–1) of the way toward `b`, both `#rrggbb`. */
function mixHex(a: string, b: string, t: number): string {
  let out = "#";
  for (let i = 1; i < 7; i += 2) {
    const x = Number.parseInt(a.slice(i, i + 2), 16);
    const y = Number.parseInt(b.slice(i, i + 2), 16);
    out += Math.round(x + (y - x) * t)
      .toString(16)
      .padStart(2, "0");
  }
  return out;
}

export const SCENE_THEMES: Readonly<Record<ThemeName, SceneTheme>> = {
  dark: {
    appearance: "dark",
    background: "#16161a",
    ground: "#1b1b1f",
    hemi: { sky: "#c9cde0", ground: "#232328", intensity: 0.75 },
    key: { position: [-14, 26, 12], color: "#f3f1eb", intensity: 2.4 },
    fill: { position: [16, 10, -12], color: "#9aa3c7", intensity: 0.45 },
    exposure: 0.9,
    clay: {
      machine: "#bdbbb5",
      machineShade: "#8f8d88",
      conveyor: "#5a5a61",
      floor: "#222226",
      area: "#2b2b31",
      operator: "#a9a7a2",
    },
    grid: { minor: "#2c2c32", major: "#41414a", cursor: "#8b8b96" },
    outline: {
      selected: "#ffffff",
      occluded: colors.dark.accent,
      hover: "#22d3ee",
      hoverOccluded: mixHex("#22d3ee", "#16161a", 0.45),
    },
    entity: { normal: colors.dark.text, rework: colors.dark["state-blocked"] },
    movement: {
      wall: "#9a9893",
      road: "#4a4a52",
      roadEdge: "#6c6c75",
      area: {
        goal: "#4f86b8",
        exit: "#3f9a6e",
        wait: "#b08d3c",
        service: "#c06a45",
        source: "#7d8a96",
      },
      walker: "#e4e2dc",
      vehicle: "#c9c7c1",
      signal: {
        green: colors.dark["state-busy"],
        amber: colors.dark["state-blocked"],
        red: colors.dark["state-down"],
      },
    },
    space: {
      aisle: "#55555d",
      aisleEdge: "#7a7a83",
      lift: "#8a8f99",
      slab: "#45454d",
      belt: "#2b2b30",
      beltFrame: "#8f949c",
      area: {
        noGo: "#b0504a",
        speedLimit: "#b08d3c",
        service: "#4f86b8",
        parking: "#7d8a96",
        zone: "#3f9a94",
      },
      areaOpacity: 0.45,
    },
    rail: {
      ballast: "#3a3a40",
      rail: "#a3a7ae",
      switch: "#c9c7c1",
      loco: "#c06a45",
      car: "#8f8d88",
      load: "#b08d3c",
    },
  },
  light: {
    appearance: "light",
    background: "#f1f1ef",
    ground: "#e7e6e2",
    hemi: { sky: "#ffffff", ground: "#aaa49a", intensity: 0.5 },
    key: { position: [10, 18, 10], color: "#ffffff", intensity: 3.2 },
    fill: { position: [-10, 10, -10], color: "#ffffff", intensity: 0.6 },
    exposure: 0.9,
    clay: {
      machine: "#d3d0c9",
      machineShade: "#b1aea7",
      conveyor: "#7b7b81",
      floor: "#d3d2cd",
      area: "#c9c7c1",
      operator: "#c7c4bd",
    },
    grid: { minor: "#d8d7d1", major: "#bfbdb6", cursor: "#7d7b75" },
    outline: {
      selected: "#18181b",
      occluded: colors.light.accent,
      hover: "#0891b2",
      hoverOccluded: mixHex("#0891b2", "#f1f1ef", 0.45),
    },
    entity: { normal: colors.light.text, rework: colors.light["state-blocked"] },
    movement: {
      wall: "#6e6c67",
      road: "#8d8d93",
      roadEdge: "#5f5f66",
      area: {
        goal: "#3b72a6",
        exit: "#2f8a5e",
        wait: "#9c7a2a",
        service: "#b0583a",
        source: "#66727e",
      },
      walker: "#27272a",
      vehicle: "#3f3f46",
      signal: {
        green: colors.light["state-busy"],
        amber: colors.light["state-blocked"],
        red: colors.light["state-down"],
      },
    },
    space: {
      aisle: "#9a9aa0",
      aisleEdge: "#6c6c73",
      lift: "#5f6670",
      slab: "#d8d6d1",
      belt: "#3a3a40",
      beltFrame: "#7f858e",
      area: {
        noGo: "#a8463f",
        speedLimit: "#9c7a2a",
        service: "#3b72a6",
        parking: "#66727e",
        zone: "#2a8580",
      },
      areaOpacity: 0.45,
    },
    rail: {
      ballast: "#a29e95",
      rail: "#55585e",
      switch: "#3a3a40",
      loco: "#b45d39",
      car: "#7f858e",
      load: "#9c7a2a",
    },
  },
};

/** Relative luminance (0–1) of a `#rrggbb` colour. */
export function luma(hex: string): number {
  const h = hex.replace("#", "");
  const c = (i: number) => Number.parseInt(h.slice(i, i + 2), 16) / 255;
  return 0.2126 * c(0) + 0.7152 * c(2) + 0.0722 * c(4);
}

/**
 * Ink-edge colour from the backdrop's luminance: near-black lines on light scenes; on dark
 * scenes the backdrop's own hue lifted toward white, so lines read native rather than glowing.
 */
export function inkColorFor(background: string): string {
  if (luma(background) > 0.5) return "#1a1d24";
  const h = background.replace("#", "");
  let out = "#";
  for (let i = 0; i < 3; i++) {
    const c = Number.parseInt(h.slice(i * 2, i * 2 + 2), 16) / 255;
    out += Math.round((c + (1 - c) * 0.42) * 255)
      .toString(16)
      .padStart(2, "0");
  }
  return out;
}

/** Dark scenes run the ink partly transparent; full-strength lines read as a glowing wireframe. */
export function inkOpacityFor(background: string): number {
  return luma(background) > 0.5 ? 0.55 : 0.4;
}
