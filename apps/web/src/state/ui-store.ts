import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { KeymapName } from "../workspace/keymap.ts";
import {
  type PanelAction,
  type PanelLayout,
  panelsReducer,
  parseLayout,
  serializeLayout,
} from "./panels.ts";

export type WorkspaceTab = "process" | "layout" | "3d" | "experiments" | "results";
export type DockTab = "run" | "problems" | "console" | "agent";
export type Theme = "dark" | "light";

const PANELS_KEY = "unbuilt.panels";

interface UiState {
  theme: Theme;
  keymap: KeymapName;
  tab: WorkspaceTab;
  dockTab: DockTab;
  panels: PanelLayout;
  scenario: string;
  selection: readonly string[];
  renaming: string | null;
  commandOpen: boolean;
  shortcutsOpen: boolean;
  setTheme(theme: Theme): void;
  setKeymap(keymap: KeymapName): void;
  setTab(tab: WorkspaceTab): void;
  setDockTab(tab: DockTab): void;
  dispatchPanels(action: PanelAction): void;
  setScenario(id: string): void;
  select(ids: readonly string[]): void;
  toggleSelected(id: string): void;
  setRenaming(id: string | null): void;
  setCommandOpen(open: boolean): void;
  setShortcutsOpen(open: boolean): void;
}

const sameIds = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id, i) => id === b[i]);

const storage = typeof localStorage === "undefined" ? null : localStorage;

export const useUi = create<UiState>()(
  persist(
    (set, get) => ({
      theme: "dark",
      keymap: "unbuilt",
      tab: "process",
      dockTab: "run",
      panels: parseLayout(storage?.getItem(PANELS_KEY) ?? null),
      scenario: "baseline",
      selection: [],
      renaming: null,
      commandOpen: false,
      shortcutsOpen: false,
      setTheme: (theme) => set({ theme }),
      setKeymap: (keymap) => set({ keymap }),
      setTab: (tab) => set({ tab }),
      setDockTab: (dockTab) => {
        const panels = get().panels.panels.dock?.collapsed
          ? panelsReducer(get().panels, { type: "toggle", id: "dock" })
          : get().panels;
        set({ dockTab, panels });
      },
      dispatchPanels: (action) => {
        const next = panelsReducer(get().panels, action);
        if (next !== get().panels) {
          set({ panels: next });
          storage?.setItem(PANELS_KEY, serializeLayout(next));
        }
      },
      setScenario: (scenario) => set({ scenario }),
      select: (ids) => {
        if (!sameIds(ids, get().selection)) set({ selection: ids });
      },
      toggleSelected: (id) => {
        const s = get().selection;
        set({ selection: s.includes(id) ? s.filter((x) => x !== id) : [...s, id] });
      },
      setRenaming: (renaming) => set({ renaming }),
      setCommandOpen: (commandOpen) => set({ commandOpen }),
      setShortcutsOpen: (shortcutsOpen) => set({ shortcutsOpen }),
    }),
    {
      name: "unbuilt.workspace.ui",
      version: 2,
      partialize: (s) => ({ theme: s.theme, keymap: s.keymap, tab: s.tab, dockTab: s.dockTab }),
    },
  ),
);
