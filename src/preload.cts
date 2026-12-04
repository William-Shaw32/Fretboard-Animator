import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("animationLibrary", {
  list: () => ipcRenderer.invoke("animation-library:list"),
  read: (id: string) => ipcRenderer.invoke("animation-library:read", id),
  // The only write: renaming a section marker. The main process validates the renamed score before saving it.
  renameSection: (id: string, index: number, label: string) =>
    ipcRenderer.invoke("animation-library:rename-section", id, index, label),
});
