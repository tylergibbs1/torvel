import { panel } from "@torvel/ui";
/**
 * Panel layout as a pure reducer. Sizes are a user preference (never in the project file or
 * undo history), persisted as versioned JSON. Unknown panel ids from newer builds are kept.
 */

export type PanelZone = "left" | "right" | "bottom" | "left-bottom";

export interface PanelSpec {
  id: string;
  zone: PanelZone;
  /** Pixels. The library keeps a registered panel at its pixel size when the window resizes. */
  min: number;
  default: number;
  max: number;
  /**
   * Calm by default (docs/audits/density.md): a collapsed panel shows only its header or strip.
   * For Properties, collapsed means the column is hidden while nothing is selected.
   */
  defaultCollapsed: boolean;
}

export const PANEL_REGISTRY = [
  {
    id: "projects",
    zone: "left",
    min: 200,
    default: panel.left,
    max: 420,
    defaultCollapsed: false,
  },
  { id: "palette", zone: "left-bottom", min: 120, default: 240, max: 640, defaultCollapsed: true },
  {
    id: "properties",
    zone: "right",
    min: 280,
    default: panel.right,
    max: 480,
    defaultCollapsed: true,
  },
  // Sizes from the tokens (DESIGN.md), so the spec and the app cannot disagree.
  { id: "dock", zone: "bottom", min: 140, default: panel.dock, max: 480, defaultCollapsed: true },
] as const satisfies readonly PanelSpec[];

/** Bump when a default changes, and record what the old version stored in RETIRED. */
export const LAYOUT_VERSION = 3;

/**
 * What a layout stored at an earlier version holds that was never the user's choice, so it
 * migrates to the current default. A size or state the user chose stays.
 */
interface Retired {
  /** Old default sizes, or "all" when that version's stored sizes cannot be trusted. */
  sizes: "all" | Readonly<Record<string, number>>;
  /** Old default collapsed states. */
  collapsed?: Readonly<Record<string, boolean>>;
}

const RETIRED: Readonly<Record<number, Retired>> = {
  1: { sizes: { dock: 220 } },
  // v2 persisted sizes the library scaled when the window grew, not only the user's drags.
  2: { sizes: "all", collapsed: { palette: false, properties: false, dock: false } },
};

export type PanelId = (typeof PANEL_REGISTRY)[number]["id"];

export interface PanelEntry {
  size: number;
  collapsed: boolean;
}

export interface PanelLayout {
  version: typeof LAYOUT_VERSION;
  panels: Readonly<Record<string, PanelEntry>>;
}

export type PanelAction =
  | { type: "resize"; id: PanelId; size: number }
  | { type: "toggle"; id: PanelId }
  | { type: "setCollapsed"; id: PanelId; collapsed: boolean }
  | { type: "reset" };

const spec = (id: string): PanelSpec | undefined => PANEL_REGISTRY.find((p) => p.id === id);

export function defaultLayout(): PanelLayout {
  return {
    version: LAYOUT_VERSION,
    panels: Object.fromEntries(
      PANEL_REGISTRY.map((p) => [p.id, { size: p.default, collapsed: p.defaultCollapsed }]),
    ),
  };
}

export function clampSize(id: string, size: number): number {
  const s = spec(id);
  if (!s) return size;
  return Math.round(Math.min(s.max, Math.max(s.min, size)));
}

export function panelsReducer(state: PanelLayout, action: PanelAction): PanelLayout {
  switch (action.type) {
    case "resize": {
      const size = clampSize(action.id, action.size);
      const cur = state.panels[action.id] ?? { size, collapsed: false };
      if (cur.size === size) return state;
      return { ...state, panels: { ...state.panels, [action.id]: { ...cur, size } } };
    }
    case "toggle":
      return panelsReducer(state, {
        type: "setCollapsed",
        id: action.id,
        collapsed: !panelCollapsed(state, action.id),
      });
    case "setCollapsed": {
      const s = spec(action.id);
      const cur = state.panels[action.id] ?? {
        size: s?.default ?? 240,
        collapsed: s?.defaultCollapsed ?? false,
      };
      if (cur.collapsed === action.collapsed && state.panels[action.id]) return state;
      return {
        ...state,
        panels: { ...state.panels, [action.id]: { ...cur, collapsed: action.collapsed } },
      };
    }
    case "reset": {
      const fresh = defaultLayout();
      // Keep entries for panels this build doesn't know, so a newer build's layout survives.
      const unknown = Object.fromEntries(Object.entries(state.panels).filter(([id]) => !spec(id)));
      return { ...fresh, panels: { ...unknown, ...fresh.panels } };
    }
  }
}

/** True when `size` stored at `version` was not the user's choice, for every later bump. */
function retiredSize(version: number, id: string, size: number): boolean {
  for (let v = version; v < LAYOUT_VERSION; v++) {
    const sizes = RETIRED[v]?.sizes;
    if (sizes === "all" ? spec(id) !== undefined : sizes?.[id] === size) return true;
  }
  return false;
}

/** True when `collapsed` stored at `version` was that version's untouched default. */
function retiredCollapsed(version: number, id: string, collapsed: boolean): boolean {
  for (let v = version; v < LAYOUT_VERSION; v++) {
    if (RETIRED[v]?.collapsed?.[id] === collapsed) return true;
  }
  return false;
}

/**
 * The resizes to persist after the library finishes a layout change: only the user's own
 * separator drags are a preference. Window resizes, mounts and constraint fixes are not, and
 * persisting them would bake a small window's (or a grown window's) sizes into every later open.
 */
export function userResizes(
  sizes: Readonly<Record<string, number>>,
  meta: { readonly isUserInteraction: boolean },
): PanelAction[] {
  if (!meta.isUserInteraction) return [];
  return PANEL_REGISTRY.flatMap((p) => {
    const size = sizes[p.id];
    return size === undefined ? [] : [{ type: "resize" as const, id: p.id, size }];
  });
}

/**
 * Parses persisted JSON, migrating older versions forward. Anything malformed or from a newer
 * version falls back to defaults. Unknown panel ids are kept.
 */
export function parseLayout(json: string | null): PanelLayout {
  const base = defaultLayout();
  if (!json) return base;
  try {
    const raw = JSON.parse(json) as { version?: unknown; panels?: unknown };
    const version = raw.version;
    if (
      typeof version !== "number" ||
      !Number.isInteger(version) ||
      version < 1 ||
      version > LAYOUT_VERSION ||
      typeof raw.panels !== "object" ||
      raw.panels === null
    )
      return base;
    const panels: Record<string, PanelEntry> = { ...base.panels };
    for (const [id, v] of Object.entries(raw.panels as Record<string, unknown>)) {
      const e = v as Partial<PanelEntry>;
      if (typeof e?.size !== "number" || typeof e.collapsed !== "boolean") continue;
      const size = retiredSize(version, id, e.size) ? (spec(id)?.default ?? e.size) : e.size;
      const collapsed = retiredCollapsed(version, id, e.collapsed)
        ? (spec(id)?.defaultCollapsed ?? e.collapsed)
        : e.collapsed;
      panels[id] = { size: clampSize(id, size), collapsed };
    }
    return { version: LAYOUT_VERSION, panels };
  } catch {
    return base;
  }
}

export const serializeLayout = (layout: PanelLayout): string => JSON.stringify(layout);

export function panelSize(layout: PanelLayout, id: PanelId): number {
  return layout.panels[id]?.size ?? spec(id)?.default ?? 240;
}
export function panelCollapsed(layout: PanelLayout, id: PanelId): boolean {
  return layout.panels[id]?.collapsed ?? spec(id)?.defaultCollapsed ?? false;
}
