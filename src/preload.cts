import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("animationLibrary", {
  list: () => ipcRenderer.invoke("animation-library:list"),
  read: (id: string) => ipcRenderer.invoke("animation-library:read", id),
});
