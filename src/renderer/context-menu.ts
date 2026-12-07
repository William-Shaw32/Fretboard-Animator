export interface MenuItem {
  text: string;
  /** A short note on the right, such as a shortcut or the value the item would set. */
  hint?: string;
  enabled: boolean;
  /** Draws a line above the item, to set apart one that acts on more than what was right-clicked. */
  separated?: boolean;
  run(): void;
}

export interface ContextMenuOptions {
  label: string;
  items: MenuItem[];
  /** Where to open the menu, in window coordinates. It moves to stay on screen. */
  x: number;
  y: number;
  /** Closes the menu when aborted, such as when the animation it belongs to is closed. */
  signal: AbortSignal;
  /** Gets focus back when the menu is closed from the keyboard. */
  returnFocus?: HTMLElement;
}

/**
 * Opens a right-click menu of buttons. Arrow keys move between the enabled items, and Escape, Tab, a click
 * elsewhere, or leaving the window closes it. Returns a function that closes it.
 */
export function openContextMenu(options: ContextMenuOptions): () => void {
  const menu = document.createElement("div");
  menu.className = "context-menu";
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", options.label);
  const dismiss = new AbortController();
  const close = (refocus: boolean): void => {
    if (dismiss.signal.aborted) return;
    dismiss.abort();
    menu.remove();
    if (refocus) options.returnFocus?.focus({ preventScroll: true });
  };

  const entries = options.items.map(({ text, hint, enabled, separated, run }) => {
    if (separated) {
      const line = document.createElement("div");
      line.className = "context-menu-separator";
      line.setAttribute("role", "separator");
      menu.append(line);
    }
    const item = document.createElement("button");
    item.type = "button";
    item.className = "context-menu-item";
    item.setAttribute("role", "menuitem");
    item.disabled = !enabled;
    const name = document.createElement("span");
    name.textContent = text;
    item.append(name);
    if (hint) {
      const detail = document.createElement("span");
      detail.className = "context-menu-hint";
      detail.textContent = hint;
      item.append(detail);
    }
    item.addEventListener("click", () => {
      close(false);
      run();
    });
    menu.append(item);
    return item;
  });

  menu.addEventListener("keydown", event => {
    const enabled = entries.filter(item => !item.disabled);
    const at = enabled.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "Escape" || event.key === "Tab") close(true);
    else if (event.key === "ArrowDown") enabled[(at + 1) % enabled.length]?.focus();
    else if (event.key === "ArrowUp") enabled[(at - 1 + enabled.length) % enabled.length]?.focus();
    else return;
    event.preventDefault();
    event.stopPropagation();
  }, { signal: dismiss.signal });
  const outside = (event: Event): void => {
    if (!menu.contains(event.target as Node)) close(false);
  };
  document.addEventListener("pointerdown", outside, { capture: true, signal: dismiss.signal });
  window.addEventListener("blur", () => close(false), { signal: dismiss.signal });
  window.addEventListener("resize", () => close(false), { signal: dismiss.signal });
  options.signal.addEventListener("abort", () => close(false), { signal: dismiss.signal });

  document.body.append(menu);
  // Keep the menu on screen.
  const { width, height } = menu.getBoundingClientRect();
  const { x, y } = options;
  menu.style.left = `${Math.max(4, Math.min(x, innerWidth - width - 4))}px`;
  menu.style.top = `${y + height + 4 > innerHeight ? Math.max(4, y - height) : y}px`;
  // With nothing enabled, focus the menu itself so the keyboard can still close it.
  const first = entries.find(item => !item.disabled);
  if (first) first.focus();
  else {
    menu.tabIndex = -1;
    menu.focus();
  }
  return () => close(false);
}
