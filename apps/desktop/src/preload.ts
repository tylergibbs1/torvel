import { contextBridge, type IpcRendererEvent, ipcRenderer } from "electron";
import { CHANNEL, type ServerInfo, type UnbuiltBridge } from "./bridge.ts";

const info = ipcRenderer.sendSync(CHANNEL.server) as ServerInfo | null;

if (info !== null) {
  const bridge: UnbuiltBridge = {
    version: info.version,
    server: { url: info.url, token: info.token },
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
  };
  contextBridge.exposeInMainWorld("unbuilt", bridge);
}
