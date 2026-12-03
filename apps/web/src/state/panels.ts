/**
 * Panel layout as a pure reducer. Sizes are a user preference (never in the project file or
 * undo history), persisted as versioned JSON. Unknown panel ids from newer builds are kept.
 */

export type PanelZone = "left" | "right" | "bottom" | "left-bottom";

export interface PanelSpec {
  id: string;
  zone: PanelZone;
  min: number;
  default: number;
  max: number;
}

export const PANEL_REGISTRY = [
  { id: "projects", zone: "left", min: 200, default: 248, max: 420 },
  { id: "palette", zone: "left-bottom", min: 120, default: 300, max: 640 },
  { id: "properties", zone: "right", min: 280, default: 320, max: 480 },
  // Run header (36) + one row of KPI cells and Service states, with no empty band below.
  { id: "dock", zone: "bottom", min: 140, default: 192, max: 480 },
] as const satisfies readonly PanelSpec[];

/** Bump when a default changes, and list the old defaults in RETIRED_DEFAULTS. */
export const LAYOUT_VERSION = 2;

/**
 * Defaults that earlier layout versions shipped. A stored size still equal to the old default was
 * never chosen by the user, so it migrates to the current default; a size the user dragged to stays.
 */
const RETIRED_DEFAULTS: Readonly<Record<number, Readonly<Record<string, number>>>> = {
  1: { dock: 220 },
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
  | { type: "reset" };

const spec = (id: string): PanelSpec | undefined => PANEL_REGISTRY.find((p) => p.id === id);

export function defaultLayout(): PanelLayout {
  return {
    version: LAYOUT_VERSION,
    panels: Object.fromEntries(
      PANEL_REGISTRY.map((p) => [p.id, { size: p.default, collapsed: false }]),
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
    case "toggle": {
      const cur = state.panels[action.id] ?? {
        size: spec(action.id)?.default ?? 240,
        collapsed: false,
      };
      return {
        ...state,
        panels: { ...state.panels, [action.id]: { ...cur, collapsed: !cur.collapsed } },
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

/** Sizes stored at `version` that were that version's untouched defaults, for every later bump. */
function retiredSize(version: number, id: string, size: number): boolean {
  for (let v = version; v < LAYOUT_VERSION; v++) {
    if (RETIRED_DEFAULTS[v]?.[id] === size) return true;
  }
  return false;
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
      panels[id] = { size: clampSize(id, size), collapsed: e.collapsed };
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
  return layout.panels[id]?.collapsed ?? false;
}
