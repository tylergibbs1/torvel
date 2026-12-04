import { create } from "zustand";
import { persist } from "zustand/middleware";
import { type KeymapName, parseKeymapName } from "../workspace/keymap.ts";
import { type Modal, type ModalKind, NO_MODAL, nextModal } from "./modal-state.ts";
import {
  type PanelAction,
  type PanelLayout,
  panelsReducer,
  parseLayout,
  serializeLayout,
} from "./panels.ts";

export type WorkspaceTab = "process" | "layout" | "3d" | "dynamics" | "experiments" | "results";
export type DockTab = "run" | "timeline" | "problems" | "console" | "agent";
export type Theme = "dark" | "light";
/** What the user picked in Settings; "system" follows the OS appearance. */
export type ThemePreference = Theme | "system";
/** What ⌘K lists: everything, or only blocks to insert ("Insert…", the A key). */
export type CommandMode = "all" | "insert";

const PANELS_KEY = "torvel.panels";

interface UiState {
  /** The theme in use, resolved from the preference. */
  theme: Theme;
  themePreference: ThemePreference;
  keymap: KeymapName;
  tab: WorkspaceTab;
  dockTab: DockTab;
  panels: PanelLayout;
  scenario: string;
  selection: readonly string[];
  renaming: string | null;
  /** The one open dialog, if any (modal-state.ts). Agent: tokens and how to connect an agent. */
  modal: Modal;
  /** What the palette lists; kept after it closes so its closing frame keeps its title. */
  commandMode: CommandMode;
  /** Picks a theme; `setTheme("light")` is the same as choosing Light in Settings. */
  setTheme(theme: ThemePreference): void;
  setKeymap(keymap: KeymapName): void;
  setTab(tab: WorkspaceTab): void;
  setDockTab(tab: DockTab): void;
  dispatchPanels(action: PanelAction): void;
  setScenario(id: string): void;
  select(ids: readonly string[]): void;
  toggleSelected(id: string): void;
  setRenaming(id: string | null): void;
  setCommandOpen(open: boolean, mode?: CommandMode): void;
  setShortcutsOpen(open: boolean): void;
  setSettingsOpen(open: boolean): void;
  setAgentOpen(open: boolean): void;
  /** Opens the table editor on model table `id`, on its import step when `importing`. */
  openTable(id: string, importing?: boolean): void;
  closeModal(): void;
}

const sameIds = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id, i) => id === b[i]);

const storage = typeof localStorage === "undefined" ? null : localStorage;

/** Before the user picks one, the theme follows the system (as the desktop shell's first frame does). */
const systemTheme = (): Theme =>
  typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: light)").matches
    ? "light"
    : "dark";

export const useUi = create<UiState>()(
  persist(
    (set, get) => {
      const toggle = (kind: Exclude<ModalKind, "table">, open: boolean) =>
        set({
          modal: nextModal(get().modal, open ? { type: "open", kind } : { type: "close", kind }),
        });
      return {
        theme: systemTheme(),
        themePreference: "system",
        keymap: "torvel",
        tab: "process",
        dockTab: "run",
        panels: parseLayout(storage?.getItem(PANELS_KEY) ?? null),
        scenario: "baseline",
        selection: [],
        renaming: null,
        modal: NO_MODAL,
        commandMode: "all",
        setTheme: (themePreference) =>
          set({
            themePreference,
            theme: themePreference === "system" ? systemTheme() : themePreference,
          }),
        setKeymap: (keymap) => set({ keymap }),
        setTab: (tab) => set({ tab }),
        setDockTab: (dockTab) => {
          get().dispatchPanels({ type: "setCollapsed", id: "dock", collapsed: false });
          set({ dockTab });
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
        setCommandOpen: (open, commandMode = "all") => {
          if (open) set({ commandMode });
          toggle("command", open);
        },
        setShortcutsOpen: (open) => toggle("shortcuts", open),
        setSettingsOpen: (open) => toggle("settings", open),
        setAgentOpen: (open) => toggle("agent", open),
        openTable: (table, importing = false) =>
          set({ modal: nextModal(get().modal, { type: "open-table", table, importing }) }),
        closeModal: () => set({ modal: nextModal(get().modal, { type: "close-any" }) }),
      };
    },
    {
      name: "torvel.workspace.ui",
      version: 3,
      partialize: (s) => ({
        theme: s.theme,
        themePreference: s.themePreference,
        keymap: s.keymap,
        tab: s.tab,
        dockTab: s.dockTab,
      }),
      // v2 stored only the theme the user had toggled to: keep it as their explicit choice.
      migrate: (state, version) => {
        const s = state as { theme?: Theme; themePreference?: ThemePreference };
        return version < 3 && s.theme ? { ...s, themePreference: s.theme } : s;
      },
      merge: (persisted, current) => {
        const saved = persisted as Partial<UiState>;
        const next = { ...current, ...saved, keymap: parseKeymapName(saved.keymap) };
        return next.themePreference === "system" ? { ...next, theme: systemTheme() } : next;
      },
    },
  ),
);

// While the preference is "system", follow the OS switching between light and dark.
if (typeof matchMedia === "function")
  matchMedia("(prefers-color-scheme: light)").addEventListener("change", () => {
    if (useUi.getState().themePreference === "system") useUi.setState({ theme: systemTheme() });
  });
