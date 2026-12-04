import type { CommandId } from "../../web/src/workspace/command-ids.ts";
import type {
  CloseAction,
  DocumentState,
  LeaveReason,
  UnsavedChoice,
} from "../../web/src/workspace/document-status.ts";

/** IPC channels between the preload and the main process. */
export const CHANNEL = {
  boot: "torvel:boot",
  openProject: "torvel:open-project",
  saveProject: "torvel:save-project",
  reveal: "torvel:reveal",
  command: "torvel:command",
  fullscreen: "torvel:fullscreen",
  theme: "torvel:theme",
  menuState: "torvel:menu-state",
  presence: "torvel:presence",
  documentState: "torvel:document-state",
  closeAction: "torvel:close-action",
  closeActionDone: "torvel:close-action-done",
  askUnsaved: "torvel:ask-unsaved",
  askRecover: "torvel:ask-recover",
  recentProjects: "torvel:recent-projects",
  openRecent: "torvel:open-recent",
} as const;

/** The window chrome a platform gets; decides what the toolbar must leave room for. */
export type WindowPlatform = "mac" | "windows" | "linux";

export function windowPlatform(platform: NodeJS.Platform): WindowPlatform {
  if (platform === "darwin") return "mac";
  if (platform === "win32") return "windows";
  return "linux";
}

export type AppTheme = "dark" | "light";

/**
 * One native menu item's live state, keyed by the workspace command it runs: the label the window
 * shows now ("Pause run" while running) and the keys of the active keymap profile.
 */
export interface MenuItemState {
  readonly id: CommandId;
  readonly label: string;
  readonly keys: readonly string[];
  readonly enabled: boolean;
  readonly checked: boolean;
}

/**
 * A privileged action the user must confirm in person (Touch ID or password,
 * Windows Hello). Approvals name every approval id they decide, so one prompt
 * covers "Accept all".
 */
export type PresenceRequest =
  | { readonly action: "approval.accept" | "approval.reject"; readonly ids: readonly string[] }
  | { readonly action: "agent.create_token" }
  | { readonly action: "permissions.set" }
  | { readonly action: "agent.copy_token" };

/**
 * `proofs`: one single-use proof per server call, in the order of `ids`, to send
 * as the request envelope's `presence`. `unverified`: no OS mechanism, a plain
 * dialog was clicked.
 */
export type PresenceResult =
  | {
      readonly ok: true;
      readonly presence: "verified" | "unverified";
      readonly proofs: readonly string[];
    }
  | { readonly ok: false; readonly reason: "cancelled" };

/** What the preload asks the main process for once, synchronously, before the page runs. */
export interface BootInfo {
  readonly url: string;
  readonly token: string;
  readonly version: string;
  readonly fullscreen: boolean;
}

/** What the renderer sees as `window.torvel`. Nothing else from Electron or Node reaches it. */
export interface TorvelBridge {
  /** Electron shell version of the app. */
  readonly version: string;
  /** The local server this window talks to (loopback URL and session token). */
  readonly server: { readonly url: string; readonly token: string };
  /** The native window around the page: what its title bar needs and how it changes. */
  readonly window: {
    readonly platform: WindowPlatform;
    /** Calls `listener` now with the current state, then on every change. Returns an unsubscribe. */
    onFullscreenChange(listener: (fullscreen: boolean) => void): () => void;
    /** Paints the window background and native controls (menus, dialogs, title bar) in this theme. */
    setTheme(theme: AppTheme): void;
  };
  /** Native folder picker for opening a project; null when cancelled. */
  openProjectDir(): Promise<string | null>;
  /** Native folder picker for saving a project to a new folder; null when cancelled. */
  saveProjectDir(): Promise<string | null>;
  /** Shows a file or folder in Finder / Explorer. */
  revealInFolder(path: string): Promise<void>;
  /** Native menu picks, as workspace command ids. Returns an unsubscribe function. */
  onCommand(listener: (commandId: string) => void): () => void;
  /** Mirrors each command's label, keys, enabled and checked state into the native menu. */
  setMenuState(items: readonly MenuItemState[]): void;
  /** Asks the OS to confirm a person is present, then returns proofs the server checks. */
  requirePresence(request: PresenceRequest): Promise<PresenceResult>;
  /** The unsaved-changes guard: what closing would lose, and the close prompt's answer. */
  readonly document: {
    setState(state: DocumentState): void;
    onCloseAction(handler: (action: CloseAction) => Promise<boolean>): () => void;
    askUnsaved(state: DocumentState, reason: LeaveReason): Promise<UnsavedChoice>;
    askRecover(name: string, savedAt: string): Promise<boolean>;
    /** Mirrors the recent list into File ▸ Open Recent. */
    setRecent(projects: readonly RecentProjectItem[]): void;
    /** File ▸ Open Recent picks. Returns an unsubscribe function. */
    onOpenRecent(listener: (path: string) => void): () => void;
  };
}

export interface RecentProjectItem {
  readonly path: string;
  readonly name: string;
  readonly exists: boolean;
}

/** Main → renderer: run the close prompt's answer. Renderer → main: whether the window may close. */
export interface CloseActionRequest {
  readonly id: number;
  readonly action: CloseAction;
}
