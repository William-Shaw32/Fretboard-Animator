import {
  animationKey, buildLibraryTree, instrumentKey,
  type AnimationSummary, type Grouping, type SortOrder, type TreeNode,
} from "./library-tree.js";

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
const standardInstruments = ["Bass", "Guitar"];

/** Only opening times outlast a session. The view itself starts fresh each time. */
const openedKey = "fretboard-animator.opened";

/** When each animation was last opened, by `animationKey`, kept on this computer for "Recently opened". */
function loadOpenedAt(): Record<string, number> {
  const openedAt: Record<string, number> = {};
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(openedKey) ?? "{}");
    if (saved && typeof saved === "object") {
      for (const [key, time] of Object.entries(saved)) if (Number.isFinite(time)) openedAt[key] = time as number;
    }
  } catch {
    // Start with no history if it can't be read.
  }
  return openedAt;
}

function saveOpenedAt(openedAt: Record<string, number>): void {
  try {
    localStorage.setItem(openedKey, JSON.stringify(openedAt));
  } catch {
    // The order still works for this session.
  }
}

function createButton(animation: AnimationSummary, showTitle: boolean, showArtist: boolean): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "animation-button";
  button.dataset.animationId = animation.id;
  button.classList.toggle("detail-only", !showTitle && !showArtist);

  const detail = [animation.instrument, animation.section, animation.recordingRange].filter(Boolean).join(" · ");
  for (const [className, text, shown] of [
    ["animation-title", animation.title, showTitle],
    ["animation-artist", animation.artist, showArtist],
    ["animation-detail", detail, true],
  ] as const) {
    if (!shown) continue;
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
  const tools = document.getElementById("library-tools");
  const search = document.getElementById("library-search");
  const instruments = document.getElementById("library-instruments");
  const groupingSelect = document.getElementById("library-grouping");
  const sortSelect = document.getElementById("library-sort");
  if (!list || !count || !status || !pieceTitle || !tools || !(search instanceof HTMLInputElement) || !instruments ||
    !(groupingSelect instanceof HTMLSelectElement) || !(sortSelect instanceof HTMLSelectElement)) {
    throw new Error("Missing library interface controls.");
  }

  const api = window.animationLibrary;
  if (!api) {
    status.textContent = "The animation library is unavailable.";
    pieceTitle.textContent = "No animation selected";
    return undefined;
  }

  // Each session starts the same way: grouped by artist with every artist closed, newest first, all instruments.
  const settings: { grouping: Grouping; sort: SortOrder; instrument: string; openedAt: Record<string, number> } =
    { grouping: "artist", sort: "added", instrument: "", openedAt: loadOpenedAt() };
  // Top-level groups start closed and the groups inside them start open. These are the ones changed by hand.
  const toggled = new Set<string>();
  // While searching, groups open to show matches. Groups opened or closed by hand during a search are kept here,
  // and forgotten when the search changes, so clearing it restores the tree as it was.
  let searchToggles = new Map<string, boolean>();
  let animations: AnimationSummary[] = [];
  let buttons = new Map<string, HTMLButtonElement>();
  let ids: string[] = [];
  let selectedId: string | undefined;
  let pendingId: string | undefined;
  let selectionRequest = 0;
  let openedAutomatically = false;
  let refreshTimer = 0;
  let refreshing = false;
  let loaded = false;
  let libraryMessage = "Loading library…";
  let selectionMessage = "";

  groupingSelect.value = settings.grouping;
  sortSelect.value = settings.sort;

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
      selectedId = id;
      markSelection();
      const animation = animations.find(entry => entry.id === id);
      // The order updates the next time the list is drawn, so the row doesn't jump away from the pointer.
      if (animation) settings.openedAt[animationKey(animation)] = Date.now();
      saveOpenedAt(settings.openedAt);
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

  /** Marks the open animation, and any closed group that hides it. */
  const markSelection = (): void => {
    for (const [id, button] of buttons) {
      if (id === selectedId) button.setAttribute("aria-current", "true");
      else button.removeAttribute("aria-current");
    }
    for (const header of list.querySelectorAll<HTMLButtonElement>(".group-button")) {
      const group = header.parentElement!;
      const holds = Boolean(selectedId && group.querySelector(`[data-animation-id="${selectedId}"]`));
      header.classList.toggle("holds-current", holds && header.getAttribute("aria-expanded") === "false");
    }
  };

  const isOpen = (key: string, openForSearch: boolean, depth: number): boolean =>
    searchToggles.get(key) ?? (openForSearch || (depth > 0) !== toggled.has(key));

  const renderInstruments = (): void => {
    const names = new Map<string, string>();
    for (const name of standardInstruments) names.set(instrumentKey(name), name);
    for (const { instrument } of animations) if (!names.has(instrumentKey(instrument))) names.set(instrumentKey(instrument), instrument);
    if (settings.instrument && !names.has(instrumentKey(settings.instrument))) names.set(instrumentKey(settings.instrument), settings.instrument);
    const choices: [string, string][] = [["", "All"], ...[...names].sort(([a], [b]) => a.localeCompare(b))];
    const signature = JSON.stringify([choices, instrumentKey(settings.instrument)]);
    if (instruments.dataset.signature === signature) return;
    instruments.dataset.signature = signature;
    const focused = instruments.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.instrument : undefined;
    instruments.replaceChildren(...choices.map(([key, name]) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "view-button";
      button.dataset.instrument = key;
      button.textContent = name;
      button.setAttribute("aria-pressed", String(key === instrumentKey(settings.instrument)));
      button.addEventListener("click", () => {
        settings.instrument = key ? name : "";
        render();
      });
      return button;
    }));
    if (focused !== undefined) instruments.querySelector<HTMLButtonElement>(`[data-instrument="${CSS.escape(focused)}"]`)?.focus();
  };

  const renderNodes = (nodes: TreeNode[], depth: number): DocumentFragment => {
    const fragment = document.createDocumentFragment();
    for (const node of nodes) {
      const item = document.createElement("li");
      item.style.setProperty("--depth", String(depth));
      if (node.kind === "animation") {
        item.className = "animation-item";
        const button = createButton(node.animation, node.showTitle, node.showArtist);
        button.addEventListener("click", () => void select(node.animation.id));
        buttons.set(node.animation.id, button);
        item.append(button);
      } else {
        item.className = `library-group ${node.level}-group`;
        const open = isOpen(node.key, node.openForSearch, depth);
        const header = document.createElement("button");
        header.type = "button";
        header.className = "group-button";
        header.dataset.groupKey = node.key;
        header.title = node.detail ? `${node.label} · ${node.detail}` : node.label;
        header.setAttribute("aria-expanded", String(open));
        const name = document.createElement("span");
        name.className = "group-name";
        name.textContent = node.label;
        header.append(name);
        if (node.detail) {
          const detail = document.createElement("span");
          detail.className = "group-detail";
          detail.textContent = node.detail;
          header.append(detail);
        }
        const total = document.createElement("span");
        total.className = "group-count";
        total.textContent = String(node.count);
        total.setAttribute("aria-label", `${node.count} ${node.count === 1 ? "animation" : "animations"}`);
        header.append(total);
        header.addEventListener("click", () => {
          const opening = header.getAttribute("aria-expanded") !== "true";
          if (search.value.trim()) searchToggles.set(node.key, opening);
          else if (toggled.has(node.key)) toggled.delete(node.key);
          else toggled.add(node.key);
          header.setAttribute("aria-expanded", String(opening));
          children.hidden = !opening;
          markSelection();
        });
        const children = document.createElement("ul");
        children.className = "group-children";
        children.hidden = !open;
        children.append(renderNodes(node.children, depth + 1));
        item.append(header, children);
      }
      fragment.append(item);
    }
    return fragment;
  };

  const render = (): void => {
    renderInstruments();
    const focused = document.activeElement instanceof HTMLButtonElement && list.contains(document.activeElement)
      ? document.activeElement
      : undefined;
    const focusSelector = focused?.dataset.animationId ? `[data-animation-id="${focused.dataset.animationId}"]`
      : focused?.dataset.groupKey ? `[data-group-key="${CSS.escape(focused.dataset.groupKey)}"]` : undefined;
    const tree = buildLibraryTree(animations, {
      grouping: settings.grouping, sort: settings.sort, instrument: settings.instrument,
      query: search.value, openedAt: settings.openedAt,
    });
    buttons = new Map();
    list.replaceChildren(renderNodes(tree.nodes, 0));
    list.hidden = tree.shown === 0;
    tools.hidden = animations.length === 0;
    markSelection();
    if (focusSelector) list.querySelector<HTMLButtonElement>(focusSelector)?.focus({ preventScroll: true });
    const total = animations.length;
    count.hidden = total === 0;
    count.textContent = tree.shown === total
      ? `${total} ${total === 1 ? "animation" : "animations"}`
      : `${tree.shown} of ${total}`;
    libraryMessage = !loaded ? libraryMessage
      : total === 0 ? "No saved animations yet."
      : tree.shown === 0 ? "No animations match." : "";
    publishStatus();
  };

  search.addEventListener("input", () => {
    searchToggles = new Map();
    render();
  });
  groupingSelect.addEventListener("change", () => {
    settings.grouping = groupingSelect.value as Grouping;
    render();
  });
  sortSelect.addEventListener("change", () => {
    settings.sort = sortSelect.value as SortOrder;
    render();
  });
  document.addEventListener("keydown", event => {
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "f" && !tools.hidden) {
      event.preventDefault();
      search.focus();
      search.select();
    }
  });

  const refresh = async (): Promise<void> => {
    window.clearTimeout(refreshTimer);
    if (refreshing) return;
    refreshing = true;
    try {
      const latest = await api.list();
      animations = latest;
      // Library IDs identify immutable scores. Keep the existing DOM between saves.
      const changed = !loaded || ids.length !== latest.length || latest.some(({ id }, index) => id !== ids[index]);
      ids = latest.map(({ id }) => id);
      loaded = true;
      if (changed) render();
      if (!openedAutomatically && latest.length > 0) {
        openedAutomatically = true;
        // Reopen what was open last time, or else the newest animation.
        const opened = (animation: AnimationSummary): number => settings.openedAt[animationKey(animation)] ?? -Infinity;
        const last = latest.reduce((best, animation) => opened(animation) > opened(best) ? animation : best, latest[0]);
        void select(last.id);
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
