import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("animationLibrary", {
  list: () => ipcRenderer.invoke("animation-library:list"),
  read: (id: string) => ipcRenderer.invoke("animation-library:read", id),
  // The only writes: replacing a saved animation's section markers, or the BPMs of its tempos. The main process
  // validates the edited score with the Parser before saving it, and nothing else in the score can change.
  setSections: (id: string, sections: { label: string; startTick: number }[]) =>
    ipcRenderer.invoke("animation-library:set-sections", id, sections),
  setTempos: (id: string, tempos: { startTick: number; bpm: number }[]) =>
    ipcRenderer.invoke("animation-library:set-tempos", id, tempos),
  // The tempos as researched, before any edits in the player, for resetting them.
  researchedTempos: (id: string) => ipcRenderer.invoke("animation-library:researched-tempos", id),
});
