/** IPC channels between the preload and the main process. */
export const CHANNEL = {
  server: "unbuilt:server",
  openProject: "unbuilt:open-project",
  saveProject: "unbuilt:save-project",
  reveal: "unbuilt:reveal",
  command: "unbuilt:command",
} as const;

export interface ServerInfo {
  readonly url: string;
  readonly token: string;
  readonly version: string;
}

/** What the renderer sees as `window.unbuilt`. Nothing else from Electron or Node reaches it. */
export interface UnbuiltBridge {
  /** Electron shell version of the app. */
  readonly version: string;
  /** The local server this window talks to (loopback URL and session token). */
  readonly server: { readonly url: string; readonly token: string };
  /** Native folder picker for opening a project; null when cancelled. */
  openProjectDir(): Promise<string | null>;
  /** Native folder picker for saving a project to a new folder; null when cancelled. */
  saveProjectDir(): Promise<string | null>;
  /** Shows a file or folder in Finder / Explorer. */
  revealInFolder(path: string): Promise<void>;
  /** Native menu picks, as workspace command ids. Returns an unsubscribe function. */
  onCommand(listener: (commandId: string) => void): () => void;
}
