import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  app,
  BrowserWindow,
  dialog,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  ipcMain,
  Menu,
  session,
  shell,
} from "electron";
import { z } from "zod";
import keymap from "../../web/keymaps/unbuilt.json" with { type: "json" };
import labels from "../../web/src/locales/en.json" with { type: "json" };
import { CHANNEL, type ServerInfo } from "./bridge.ts";
import { menuTemplate } from "./menu.ts";
import { confineWindow, hardenSession, originOf } from "./security.ts";
import { type ServerProcess, spawnServer } from "./server-process.ts";

const isDev = !app.isPackaged;
const here = fileURLToPath(new URL(".", import.meta.url));
/** Set by `pnpm --filter @unbuilt/desktop dev`: the Vite dev server for apps/web. */
const devRendererUrl = isDev ? process.env.UNBUILT_RENDERER_URL : undefined;

let server: ServerProcess | null = null;
let mainWindow: BrowserWindow | null = null;
let appOrigin = "";
let quitting = false;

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
    if (quitting || server === null) return;
    event.preventDefault();
    quitting = true;
    void server.stop().finally(() => app.quit());
  });
}

/** Spawns apps/server under Electron's own Node (it strips TypeScript types natively). */
function launchServer(): Promise<ServerProcess> {
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: "1" };
  const roots = ["--root", app.getPath("documents")];
  if (devRendererUrl !== undefined) {
    const origin = originOf(devRendererUrl);
    if (origin === null) throw new Error(`UNBUILT_RENDERER_URL is not a URL: ${devRendererUrl}`);
    return spawnServer({
      command: process.execPath,
      args: [join(here, "../../server/src/main.ts"), "--allow-origin", origin, ...roots],
      env,
    });
  }
  const resources = isDev ? join(here, "..") : process.resourcesPath;
  const serverEntry = isDev
    ? join(here, "../../server/src/main.ts")
    : join(resources, "server/main.mjs");
  const webDist = isDev ? join(here, "../../web/dist") : join(resources, "web");
  return spawnServer({
    command: process.execPath,
    args: [serverEntry, "--static", webDist, ...roots],
    env,
  });
}

async function start(): Promise<void> {
  server = await launchServer();
  void server.exited.then((code) => {
    if (quitting) return;
    dialog.showErrorBox("Unbuilt", `The local server stopped unexpectedly (exit ${code}).`);
    quitting = true;
    app.quit();
  });
  const rendererUrl = devRendererUrl ?? server.url;
  appOrigin = originOf(rendererUrl) ?? server.url;
  hardenSession(session.defaultSession, appOrigin, isDev);
  registerIpc(server);
  createWindow(rendererUrl);
}

function createWindow(url: string): void {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    show: false,
    title: "Unbuilt",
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
  win.once("ready-to-show", () => win.show());
  win.on("closed", () => {
    mainWindow = null;
  });
  Menu.setApplicationMenu(
    Menu.buildFromTemplate(
      menuTemplate({
        isMac: process.platform === "darwin",
        isDev,
        keymap,
        labels,
        run: (id) => mainWindow?.webContents.send(CHANNEL.command, id),
      }),
    ),
  );
  void win.loadURL(url);
}

/** Only the app's own top frame may use the bridge. */
const trusted = (event: IpcMainEvent | IpcMainInvokeEvent) =>
  event.senderFrame !== null &&
  event.senderFrame.parent === null &&
  originOf(event.senderFrame.url) === appOrigin;

const PathArg = z.string().min(1).max(4096);

function registerIpc(running: ServerProcess): void {
  ipcMain.on(CHANNEL.server, (event) => {
    const info: ServerInfo = { url: running.url, token: running.token, version: app.getVersion() };
    event.returnValue = trusted(event) ? info : null;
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
  ipcMain.handle(CHANNEL.reveal, (event, raw: unknown) => {
    const path = PathArg.safeParse(raw);
    if (!trusted(event) || !path.success) return;
    shell.showItemInFolder(path.data);
  });
}

function fatal(err: unknown): void {
  dialog.showErrorBox("Unbuilt could not start", err instanceof Error ? err.message : String(err));
  quitting = true;
  void server?.stop();
  app.quit();
}
