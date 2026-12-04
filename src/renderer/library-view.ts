interface AnimationSummary {
  id: string;
  title: string;
  artist: string;
  instrument: string;
  section: string;
  recordingRange?: string;
}

interface AnimationLibrary {
  list(): Promise<AnimationSummary[]>;
  read(id: string): Promise<string | null>;
  setSections(id: string, sections: SectionEdit[]): Promise<AnimationSummary>;
}

export interface SectionEdit {
  label: string;
  startTick: number;
}

export interface LibraryControls {
  /** Saves an animation's edited sections and returns its new ID. The open animation stays open. */
  setSections(id: string, sections: SectionEdit[]): Promise<string>;
}

declare global {
  interface Window {
    animationLibrary?: AnimationLibrary;
  }
}

const refreshIntervalMs = 1500;

function createButton(animation: AnimationSummary): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "animation-button";
  button.dataset.animationId = animation.id;

  const detail = [animation.instrument, animation.section, animation.recordingRange].filter(Boolean).join(" · ");
  for (const [className, text] of [
    ["animation-title", animation.title],
    ["animation-artist", animation.artist],
    ["animation-detail", detail],
  ]) {
    const label = document.createElement("span");
    label.className = className;
    label.textContent = text;
    button.append(label);
  }
  return button;
}

export function mountLibrary(openAnimation: (json: string, id: string) => void): LibraryControls | undefined {
  const list = document.getElementById("animation-list");
  const count = document.getElementById("library-count");
  const status = document.getElementById("library-status");
  const pieceTitle = document.getElementById("piece-title");
  if (!list || !count || !status || !pieceTitle) throw new Error("Missing library interface controls.");

  const api = window.animationLibrary;
  if (!api) {
    status.textContent = "The animation library is unavailable.";
    pieceTitle.textContent = "No animation selected";
    return undefined;
  }

  let buttons = new Map<string, HTMLButtonElement>();
  let ids: string[] = [];
  let selectedId: string | undefined;
  let pendingId: string | undefined;
  let selectionRequest = 0;
  let openedAutomatically = false;
  let refreshTimer = 0;
  let refreshing = false;
  let libraryMessage = "Loading library…";
  let selectionMessage = "";

  const publishStatus = (): void => {
    const message = selectionMessage || libraryMessage;
    if (status.textContent !== message) status.textContent = message;
    status.classList.toggle("sr-only", !message);
  };

  const select = async (id: string): Promise<void> => {
    if (pendingId === id) return;
    const request = ++selectionRequest;
    if (id === selectedId) {
      pendingId = undefined;
      selectionMessage = "";
      publishStatus();
      return;
    }

    pendingId = id;
    selectionMessage = "Opening animation…";
    publishStatus();
    try {
      const json = await api.read(id);
      if (request !== selectionRequest) return;
      if (json === null) throw new Error("The saved animation was not found.");
      openAnimation(json, id);
      if (selectedId) buttons.get(selectedId)?.removeAttribute("aria-current");
      selectedId = id;
      buttons.get(id)?.setAttribute("aria-current", "true");
      selectionMessage = "";
    } catch (error) {
      if (request !== selectionRequest) return;
      console.error("Could not open a saved animation.", error);
      selectionMessage = "Could not open this animation.";
      if (!selectedId) pieceTitle.textContent = "No animation selected";
    } finally {
      if (request === selectionRequest) {
        pendingId = undefined;
        publishStatus();
      }
    }
  };

  const render = (animations: AnimationSummary[]): void => {
    // Library IDs identify immutable scores. Keep the existing DOM between saves.
    if (ids.length === animations.length && animations.every(({ id }, index) => id === ids[index])) return;
    const focused = document.activeElement;
    const focusedId = focused instanceof HTMLButtonElement && list.contains(focused)
      ? focused.dataset.animationId
      : undefined;

    ids = animations.map(({ id }) => id);
    buttons = new Map();
    const entries = document.createDocumentFragment();
    for (const animation of animations) {
      const item = document.createElement("li");
      item.className = "animation-item";
      const button = createButton(animation);
      if (animation.id === selectedId) button.setAttribute("aria-current", "true");
      button.addEventListener("click", () => void select(animation.id));
      item.append(button);
      entries.append(item);
      buttons.set(animation.id, button);
    }
    list.replaceChildren(entries);
    list.hidden = animations.length === 0;
    if (focusedId) buttons.get(focusedId)?.focus({ preventScroll: true });
    count.hidden = animations.length === 0;
    count.textContent = `${animations.length} ${animations.length === 1 ? "animation" : "animations"}`;
  };

  const refresh = async (): Promise<void> => {
    window.clearTimeout(refreshTimer);
    if (refreshing) return;
    refreshing = true;
    try {
      const animations = await api.list();
      render(animations);
      libraryMessage = animations.length === 0 ? "No saved animations yet." : "";
      if (!openedAutomatically && animations.length > 0) {
        openedAutomatically = true;
        void select(animations[0].id);
      } else if (!selectedId && !pendingId) {
        pieceTitle.textContent = "No animation selected";
      }
    } catch (error) {
      const message = "The library could not be loaded. Retrying…";
      if (libraryMessage !== message) console.error("Could not list saved animations.", error);
      libraryMessage = message;
      if (!selectedId && !pendingId) pieceTitle.textContent = "No animation selected";
    } finally {
      publishStatus();
      refreshing = false;
      refreshTimer = window.setTimeout(() => void refresh(), refreshIntervalMs);
    }
  };

  window.addEventListener("focus", () => void refresh());
  void refresh();

  return {
    setSections: async (id, sections) => {
      const { id: newId } = await api.setSections(id, sections);
      // The edited score has a new ID. Keep it selected without reopening it, then show the new list.
      if (selectedId === id) {
        selectedId = newId;
        // A refresh may already have drawn the new list while the rename was saving.
        buttons.get(newId)?.setAttribute("aria-current", "true");
      }
      void refresh();
      return newId;
    },
  };
}
