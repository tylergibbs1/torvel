import { contextBridge, type IpcRendererEvent, ipcRenderer } from "electron";
import {
  type BootInfo,
  CHANNEL,
  type CloseActionRequest,
  type TorvelBridge,
  windowPlatform,
} from "./bridge.ts";

const info = ipcRenderer.sendSync(CHANNEL.boot) as BootInfo | null;

if (info !== null) {
  let fullscreen = info.fullscreen;
  const fullscreenListeners = new Set<(fullscreen: boolean) => void>();
  ipcRenderer.on(CHANNEL.fullscreen, (_event, value: unknown) => {
    if (typeof value !== "boolean") return;
    fullscreen = value;
    for (const l of fullscreenListeners) l(value);
  });

  const bridge: TorvelBridge = {
    version: info.version,
    server: { url: info.url, token: info.token },
    window: {
      platform: windowPlatform(process.platform),
      onFullscreenChange: (listener) => {
        fullscreenListeners.add(listener);
        listener(fullscreen);
        return () => {
          fullscreenListeners.delete(listener);
        };
      },
      setTheme: (theme) => ipcRenderer.send(CHANNEL.theme, theme),
    },
    openProjectDir: () => ipcRenderer.invoke(CHANNEL.openProject),
    saveProjectDir: () => ipcRenderer.invoke(CHANNEL.saveProject),
    revealInFolder: (path) => ipcRenderer.invoke(CHANNEL.reveal, String(path)),
    onCommand: (listener) => {
      const handler = (_event: IpcRendererEvent, id: unknown) => {
        if (typeof id === "string") listener(id);
      };
      ipcRenderer.on(CHANNEL.command, handler);
      return () => {
        ipcRenderer.off(CHANNEL.command, handler);
      };
    },
    setMenuState: (items) => ipcRenderer.send(CHANNEL.menuState, items),
    requirePresence: (request) => ipcRenderer.invoke(CHANNEL.presence, request),
    document: {
      setState: (state) => ipcRenderer.send(CHANNEL.documentState, state),
      askUnsaved: (state, reason) => ipcRenderer.invoke(CHANNEL.askUnsaved, state, reason),
      askRecover: (name, savedAt) => ipcRenderer.invoke(CHANNEL.askRecover, name, savedAt),
      setRecent: (projects) => ipcRenderer.send(CHANNEL.recentProjects, projects),
      onOpenRecent: (listener) => {
        const handler = (_event: IpcRendererEvent, path: unknown) => {
          if (typeof path === "string") listener(path);
        };
        ipcRenderer.on(CHANNEL.openRecent, handler);
        return () => {
          ipcRenderer.off(CHANNEL.openRecent, handler);
        };
      },
      onCloseAction: (handler) => {
        const listener = (_event: IpcRendererEvent, raw: unknown) => {
          const request = raw as CloseActionRequest;
          void handler(request.action).then(
            (ok) => ipcRenderer.send(CHANNEL.closeActionDone, { id: request.id, ok }),
            () => ipcRenderer.send(CHANNEL.closeActionDone, { id: request.id, ok: false }),
          );
        };
        ipcRenderer.on(CHANNEL.closeAction, listener);
        return () => {
          ipcRenderer.off(CHANNEL.closeAction, listener);
        };
      },
    },
  };
  contextBridge.exposeInMainWorld("torvel", bridge);
}
