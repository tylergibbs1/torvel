import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { newPresenceKey } from "@torvel/commands/presence";
import {
  app,
  BrowserWindow,
  dialog,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  ipcMain,
  Menu,
  type NativeImage,
  nativeImage,
  nativeTheme,
  screen,
  session,
  shell,
  systemPreferences,
} from "electron";
import { z } from "zod";
import keymap from "../../web/keymaps/torvel.json" with { type: "json" };
import { en as labels } from "../../web/src/locales/en.gen.ts";
import { COMMAND_IDS, type CommandId } from "../../web/src/workspace/command-ids.ts";
import type {
  DocumentState,
  LeaveReason,
  UnsavedChoice,
} from "../../web/src/workspace/document-status.ts";
import { confirmLeave } from "../../web/src/workspace/document-status.ts";
import { aboutPanel } from "./about.ts";
import {
  parseSavedTheme,
  resolveTheme,
  ThemeArg,
  TITLEBAR_HEIGHT,
  windowColors,
} from "./appearance.ts";
import {
  type AppTheme,
  type BootInfo,
  CHANNEL,
  type CloseActionRequest,
  type MenuItemState,
} from "./bridge.ts";
import { CloseActions, type CloseGuard, nextCloseGuard } from "./close-guard.ts";
import { moveLegacyUserData } from "./legacy-name.ts";
import { commandLabels, menuTemplate, type RecentMenuItem } from "./menu.ts";
import { PresenceRequestArg, requirePresence, windowsHelloPrompt } from "./presence.ts";
import { confineWindow, hardenSession, originOf } from "./security.ts";
import { type ServerProcess, spawnServer } from "./server-process.ts";
import {
  DocumentStateArg,
  LeaveReasonArg,
  RecentListArg,
  recoverPrompt,
  unsavedPrompt,
} from "./unsaved.ts";
import {
  MIN_SIZE,
  parsePlacement,
  resolvePlacement,
  type WindowPlacement,
} from "./window-state.ts";

const isDev = !app.isPackaged;
const here = fileURLToPath(new URL(".", import.meta.url));
/** Set by `pnpm --filter @torvel/desktop dev`: the Vite dev server for apps/web. */
const devRendererUrl = isDev ? process.env.TORVEL_RENDERER_URL : undefined;
/** App icons from `pnpm gen:brand`: build/ in dev, copied into the resources when packaged. */
const iconDir = isDev ? join(here, "../build") : process.resourcesPath;

let server: ServerProcess | null = null;
/** Shared only with the server we spawn (over its stdin); signs human-presence proofs. */
const presenceKey = newPresenceKey();
let mainWindow: BrowserWindow | null = null;
let appOrigin = "";
const isMac = process.platform === "darwin";
let menuState: ReadonlyMap<CommandId, MenuItemState> = new Map();
let menuStateJson = "";
let recentProjects: readonly RecentMenuItem[] = [];
const menuLabels = commandLabels(labels);

try {
  moveLegacyUserData(app.getPath("appData"), app.getPath("userData"));
} catch (err) {
  console.warn("Could not move data saved under the old app name:", err);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });
  app.on("web-contents-created", (_event, contents) => {
    contents.on("will-attach-webview", (e) => e.preventDefault());
  });
  app.whenReady().then(start, fatal);
  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", (event) => {
    if (guard.kind === "quitting") return;
    event.preventDefault();
    void guardClose().then((ok) => {
      if (!ok) return;
      quit();
      void (server?.stop() ?? Promise.resolve()).finally(() => app.quit());
    });
  });
}

/* ---------------- unsaved changes ---------------- */

const CLEAN: DocumentState = { status: "clean", name: "", hasFolder: false };
/** What the window last reported; clean until it does (a boot screen has nothing to lose). */
let documentState: DocumentState = CLEAN;
const stateListeners = new Set<(state: DocumentState) => void>();
const closeActions = new CloseActions();
/** Whether the window may close; moved only by `nextCloseGuard`. */
let guard: CloseGuard = { kind: "open" };
/** The answer of the prompt now open (guard `asking`), so ⌘Q while it shows asks nothing twice. */
let closing: Promise<boolean> = Promise.resolve(false);
const quit = () => {
  guard = nextCloseGuard(guard, { type: "quit" });
};
/** A save that has not landed after this long is asked about rather than waited on. */
const SAVE_WAIT_MS = 15_000;

function reportDocumentState(state: DocumentState): void {
  documentState = state;
  for (const l of stateListeners) l(state);
}

/** The next state with no save in flight; after SAVE_WAIT_MS the save counts as not landed. */
function settledState(): Promise<DocumentState> {
  return new Promise((resolve) => {
    const done = (state: DocumentState) => {
      clearTimeout(timer);
      stateListeners.delete(listener);
      resolve(state);
    };
    const listener = (state: DocumentState) => {
      if (state.status !== "saving") done(state);
    };
    const timer = setTimeout(() => done({ ...documentState, status: "unsaved" }), SAVE_WAIT_MS);
    stateListeners.add(listener);
  });
}

/** Asks the window to save or keep a recovery copy; a window that is gone can do neither. */
function requestCloseAction(action: CloseActionRequest["action"]): Promise<boolean> {
  const win = mainWindow;
  if (win === null || win.isDestroyed() || win.webContents.isCrashed()) {
    return Promise.resolve(action === "discard");
  }
  return closeActions.request(action, (request) =>
    win.webContents.send(CHANNEL.closeAction, request),
  );
}

function guardClose(): Promise<boolean> {
  if (guard.kind === "allowed" || guard.kind === "quitting") return Promise.resolve(true);
  if (guard.kind === "asking") return closing;
  guard = nextCloseGuard(guard, { type: "ask" });
  closing = confirmLeave({
    state: () => documentState,
    settled: settledState,
    ask: (state) => askUnsaved(state, "close"),
    save: () => requestCloseAction("save"),
    discard: () => requestCloseAction("discard").then(() => undefined),
  }).then(
    (ok) => {
      guard = nextCloseGuard(guard, { type: "answered", ok });
      return ok;
    },
    (err: unknown) => {
      guard = nextCloseGuard(guard, { type: "answered", ok: false });
      console.error("Close guard failed:", err);
      return false;
    },
  );
  return closing;
}

/** Torvel's icon for native dialogs; without one a development build shows the runtime's badge. */
let appIcon: NativeImage | null = null;
const dialogIcon = (): NativeImage => {
  appIcon ??= nativeImage.createFromPath(join(iconDir, "icon.png"));
  return appIcon;
};

function showBox(options: Electron.MessageBoxOptions) {
  return mainWindow ? dialog.showMessageBox(mainWindow, options) : dialog.showMessageBox(options);
}

async function askUnsaved(state: DocumentState, reason: LeaveReason): Promise<UnsavedChoice> {
  const { choices, ...prompt } = unsavedPrompt(state, reason, dialogIcon());
  const r = await showBox({ ...prompt, buttons: [...prompt.buttons] });
  return choices[r.response] ?? "cancel";
}

async function askRecover(name: string, savedAt: string): Promise<boolean> {
  const prompt = recoverPrompt(name, savedAt, dialogIcon());
  const r = await showBox({ ...prompt, buttons: [...prompt.buttons] });
  return r.response === 0;
}

const PRESENCE_FLAG = "--presence-key-stdin";

/** Spawns apps/server under Electron's own Node (it strips TypeScript types natively). */
function launchServer(): Promise<ServerProcess> {
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: "1" };
  const roots = ["--root", app.getPath("documents")];
  if (devRendererUrl !== undefined) {
    const origin = originOf(devRendererUrl);
    if (origin === null) throw new Error(`TORVEL_RENDERER_URL is not a URL: ${devRendererUrl}`);
    return spawnServer({
      command: process.execPath,
      args: [
        join(here, "../../server/src/main.ts"),
        "--allow-origin",
        origin,
        ...roots,
        PRESENCE_FLAG,
      ],
      env,
      stdinSecret: presenceKey.toString("base64url"),
    });
  }
  const resources = isDev ? join(here, "..") : process.resourcesPath;
  const serverEntry = isDev
    ? join(here, "../../server/src/main.ts")
    : join(resources, "server/main.mjs");
  const webDist = isDev ? join(here, "../../web/dist") : join(resources, "web");
  return spawnServer({
    command: process.execPath,
    args: [serverEntry, "--static", webDist, ...roots, PRESENCE_FLAG],
    env,
    stdinSecret: presenceKey.toString("base64url"),
  });
}

async function start(): Promise<void> {
  // Packaged builds take the Dock icon from icon.icns; in dev Electron would show its own.
  if (isMac && isDev) app.dock?.setIcon(join(iconDir, "dock.png"));
  app.setAboutPanelOptions(
    aboutPanel(app.getVersion(), `${labels["about.credits"]}\n\n${labels["about.meshCredits"]}`),
  );
  server = await launchServer();
  void server.exited.then((code) => {
    if (guard.kind === "quitting") return;
    dialog.showErrorBox("Torvel", `The local server stopped unexpectedly (exit ${code}).`);
    quit();
    app.quit();
  });
  const rendererUrl = devRendererUrl ?? server.url;
  appOrigin = originOf(rendererUrl) ?? server.url;
  hardenSession(session.defaultSession, appOrigin, isDev);
  registerIpc(server);
  createWindow(rendererUrl);
}

/** Small JSON files under userData: read at the boundary, never trusted. */
const stored = {
  read(name: string): string | null {
    try {
      return readFileSync(join(app.getPath("userData"), name), "utf8");
    } catch {
      return null;
    }
  },
  write(name: string, value: unknown): void {
    try {
      writeFileSync(join(app.getPath("userData"), name), JSON.stringify(value));
    } catch (err) {
      console.warn(`Could not save ${name}:`, err);
    }
  },
};
const PLACEMENT_FILE = "window-state.json";
const APPEARANCE_FILE = "appearance.json";

let theme: AppTheme = "dark";
/** What appearance.json holds, so a report is written only when it changes. */
let savedTheme: AppTheme | null = null;

/** Window background, native controls and the title bar overlay, all in the app's theme. */
function applyTheme(next: AppTheme, win: BrowserWindow | null): void {
  theme = next;
  nativeTheme.themeSource = next;
  if (win === null) return;
  const c = windowColors(next);
  win.setBackgroundColor(c.background);
  if (isMac) win.invalidateShadow();
  else
    win.setTitleBarOverlay({ color: c.background, symbolColor: c.symbol, height: TITLEBAR_HEIGHT });
}

function placement(): WindowPlacement {
  const displays = screen.getAllDisplays().map((d) => d.workArea);
  return resolvePlacement(
    parsePlacement(stored.read(PLACEMENT_FILE)),
    displays,
    screen.getPrimaryDisplay().workArea,
  );
}

function rebuildMenu(): void {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate(
      menuTemplate({
        isMac,
        isDev,
        keymap,
        labels: menuLabels,
        state: menuState,
        run: (id) => mainWindow?.webContents.send(CHANNEL.command, id),
        recent: recentProjects,
        openRecent: (path) => mainWindow?.webContents.send(CHANNEL.openRecent, path),
        text: {
          newFromSample: labels["menu.newFromSample"],
          openRecent: labels["menu.openRecent"],
          noRecent: labels["menu.noRecent"],
          missing: labels["projects.missing"],
        },
      }),
    ),
  );
}

function createWindow(url: string): void {
  savedTheme = parseSavedTheme(stored.read(APPEARANCE_FILE));
  applyTheme(resolveTheme(savedTheme, nativeTheme.shouldUseDarkColors), null);
  const colors = windowColors(theme);
  const place = placement();
  const win = new BrowserWindow({
    ...place.bounds,
    minWidth: MIN_SIZE.width,
    minHeight: MIN_SIZE.height,
    show: false,
    title: "Torvel",
    // Window and taskbar icon on Windows and Linux; macOS ignores it and uses the bundle's icon.
    icon: join(iconDir, "icon.png"),
    backgroundColor: colors.background,
    // The web toolbar is the title bar: native traffic lights inset into it on macOS, a themed
    // caption-button overlay on Windows and Linux.
    ...(isMac
      ? { titleBarStyle: "hiddenInset" as const, trafficLightPosition: { x: 14, y: 15 } }
      : {
          titleBarStyle: "hidden" as const,
          titleBarOverlay: {
            color: colors.background,
            symbolColor: colors.symbol,
            height: TITLEBAR_HEIGHT,
          },
        }),
    webPreferences: {
      preload: join(here, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
    },
  });
  mainWindow = win;
  confineWindow(win, appOrigin, (external) => void shell.openExternal(external));
  win.once("ready-to-show", () => {
    if (place.maximized) win.maximize();
    win.show();
  });
  const sendFullscreen = (fullscreen: boolean) =>
    win.webContents.send(CHANNEL.fullscreen, fullscreen);
  win.on("enter-full-screen", () => sendFullscreen(true));
  win.on("leave-full-screen", () => sendFullscreen(false));
  let saveTimer: NodeJS.Timeout | undefined;
  const savePlacement = () => {
    clearTimeout(saveTimer);
    if (win.isDestroyed() || win.isFullScreen() || win.isMinimized()) return;
    stored.write(PLACEMENT_FILE, { bounds: win.getNormalBounds(), maximized: win.isMaximized() });
  };
  const saveSoon = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(savePlacement, 500);
  };
  win.on("resize", saveSoon);
  win.on("move", saveSoon);
  win.on("maximize", saveSoon);
  win.on("unmaximize", saveSoon);
  win.on("close", (event) => {
    savePlacement();
    if (guard.kind === "allowed" || guard.kind === "quitting") return;
    event.preventDefault();
    void guardClose().then((ok) => {
      if (ok && !win.isDestroyed()) win.close();
    });
  });
  win.on("closed", () => {
    mainWindow = null;
  });
  // A renderer that is gone has no edits left to lose.
  win.webContents.on("render-process-gone", () => {
    reportDocumentState(CLEAN);
    closeActions.abandon();
  });
  // A page that is (re)loading has no listener for a close request in flight: fail it, or
  // closing would wait on it forever.
  win.webContents.on("did-start-loading", () => closeActions.abandon());
  rebuildMenu();
  void win.loadURL(url);
}

/** Only the app's own top frame may use the bridge. */
const trusted = (event: IpcMainEvent | IpcMainInvokeEvent) =>
  event.senderFrame !== null &&
  event.senderFrame.parent === null &&
  originOf(event.senderFrame.url) === appOrigin;

const PathArg = z.string().min(1).max(4096);
const CloseActionDoneArg = z.object({ id: z.number().int(), ok: z.boolean() }).strict();
const MenuStateArg = z
  .array(
    z
      .object({
        id: z.enum(COMMAND_IDS),
        label: z.string().min(1).max(120),
        keys: z.array(z.string().min(1).max(40)).max(4),
        enabled: z.boolean(),
        checked: z.boolean(),
      })
      .strict(),
  )
  .max(COMMAND_IDS.length);

function registerIpc(running: ServerProcess): void {
  ipcMain.on(CHANNEL.boot, (event) => {
    const info: BootInfo = {
      url: running.url,
      token: running.token,
      version: app.getVersion(),
      fullscreen: mainWindow?.isFullScreen() ?? false,
    };
    event.returnValue = trusted(event) ? info : null;
  });
  ipcMain.on(CHANNEL.theme, (event, raw: unknown) => {
    const next = ThemeArg.safeParse(raw);
    if (!trusted(event) || !next.success) return;
    if (next.data !== theme) applyTheme(next.data, mainWindow);
    if (next.data !== savedTheme) {
      savedTheme = next.data;
      stored.write(APPEARANCE_FILE, { theme: next.data });
    }
  });
  ipcMain.on(CHANNEL.menuState, (event, raw: unknown) => {
    const items = MenuStateArg.safeParse(raw);
    if (!trusted(event) || !items.success) return;
    const json = JSON.stringify(items.data);
    if (json === menuStateJson) return;
    menuStateJson = json;
    menuState = new Map(items.data.map((i) => [i.id, i]));
    rebuildMenu();
  });
  ipcMain.on(CHANNEL.documentState, (event, raw: unknown) => {
    const state = DocumentStateArg.safeParse(raw);
    if (!trusted(event) || !state.success) return;
    reportDocumentState(state.data);
  });
  ipcMain.handle(CHANNEL.askUnsaved, (event, rawState: unknown, rawReason: unknown) => {
    const state = DocumentStateArg.safeParse(rawState);
    const reason = LeaveReasonArg.safeParse(rawReason);
    if (!trusted(event) || !state.success || !reason.success) return "cancel";
    return askUnsaved(state.data, reason.data);
  });
  ipcMain.handle(CHANNEL.askRecover, (event, rawName: unknown, rawAt: unknown) => {
    const name = z.string().max(4096).safeParse(rawName);
    const at = z.string().max(64).safeParse(rawAt);
    if (!trusted(event) || !name.success || !at.success) return false;
    return askRecover(name.data, at.data);
  });
  ipcMain.on(CHANNEL.recentProjects, (event, raw: unknown) => {
    const list = RecentListArg.safeParse(raw);
    if (!trusted(event) || !list.success) return;
    recentProjects = list.data;
    rebuildMenu();
  });
  ipcMain.on(CHANNEL.closeActionDone, (event, raw: unknown) => {
    const done = CloseActionDoneArg.safeParse(raw);
    if (!trusted(event) || !done.success) return;
    closeActions.done(done.data.id, done.data.ok);
  });
  ipcMain.handle(CHANNEL.openProject, async (event) => {
    if (!trusted(event) || !mainWindow) return null;
    const r = await dialog.showOpenDialog(mainWindow, {
      title: "Open project",
      properties: ["openDirectory"],
    });
    return r.canceled ? null : (r.filePaths[0] ?? null);
  });
  ipcMain.handle(CHANNEL.saveProject, async (event) => {
    if (!trusted(event) || !mainWindow) return null;
    const r = await dialog.showOpenDialog(mainWindow, {
      title: "Save project to folder",
      buttonLabel: "Save here",
      properties: ["openDirectory", "createDirectory", "promptToCreate"],
    });
    return r.canceled ? null : (r.filePaths[0] ?? null);
  });
  ipcMain.handle(CHANNEL.presence, async (event, raw: unknown) => {
    const request = PresenceRequestArg.safeParse(raw);
    if (!trusted(event) || !request.success || !mainWindow) {
      return { ok: false, reason: "cancelled" } as const;
    }
    const win = mainWindow;
    return requirePresence(presenceKey, request.data, {
      touchId: isMac ? (reason) => systemPreferences.promptTouchID(reason) : null,
      windowsHello: process.platform === "win32" ? windowsHelloPrompt : null,
      dialog: async (reason) => {
        const r = await dialog.showMessageBox(win, {
          type: "warning",
          message: `Do you want to ${reason}?`,
          detail:
            "This computer has no Touch ID or Windows Hello, so Torvel cannot confirm it is you. An agent controlling this window could also answer this dialog.",
          buttons: ["Cancel", "Confirm"],
          defaultId: 0,
          cancelId: 0,
        });
        return r.response === 1;
      },
    });
  });
  ipcMain.handle(CHANNEL.reveal, (event, raw: unknown) => {
    const path = PathArg.safeParse(raw);
    if (!trusted(event) || !path.success) return;
    shell.showItemInFolder(path.data);
  });
}

function fatal(err: unknown): void {
  dialog.showErrorBox("Torvel could not start", err instanceof Error ? err.message : String(err));
  quit();
  void server?.stop();
  app.quit();
}
