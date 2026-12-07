import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("animationLibrary", {
  list: () => ipcRenderer.invoke("animation-library:list"),
  read: (id: string) => ipcRenderer.invoke("animation-library:read", id),
  // The only writes: replacing a saved animation's section markers, or the BPM of one of its tempos. The main
  // process validates the edited score with the Parser before saving it, and nothing else in the score can change.
  setSections: (id: string, sections: { label: string; startTick: number }[]) =>
    ipcRenderer.invoke("animation-library:set-sections", id, sections),
  setTempo: (id: string, startTick: number, bpm: number) =>
    ipcRenderer.invoke("animation-library:set-tempo", id, startTick, bpm),
});
