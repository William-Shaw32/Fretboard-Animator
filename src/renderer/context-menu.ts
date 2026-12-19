export interface MenuItem {
  text: string;
  /** A short note on the right, such as a shortcut or the value the item would set. */
  hint?: string;
  enabled: boolean;
  /** Draws a line above the item, to set apart one that acts on more than what was right-clicked. */
  separated?: boolean;
  /** For a menu of choices, whether this is the current one: it shows a check and gets focus when the menu opens. */
  checked?: boolean;
  run(): void;
}

export interface ContextMenuOptions {
  label: string;
  items: MenuItem[];
  /** Where to open the menu, in window coordinates. It moves to stay on screen. */
  x: number;
  y: number;
  /** Puts the menu's right edge at `x` rather than its left edge, for a menu dropping from a right-hand button. */
  alignRight?: boolean;
  /** Closes the menu when aborted, such as when the animation it belongs to is closed. */
  signal: AbortSignal;
  /** Gets focus back when the menu is closed from the keyboard. */
  returnFocus?: HTMLElement;
  /**
   * The button the menu drops down from, if any. Pressing it doesn't count as a click elsewhere, so it can close
   * the menu itself, and it's marked as expanded while the menu is open.
   */
  anchor?: HTMLElement;
  /** Called once when the menu closes, however it closes. */
  onClose?(): void;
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
    options.anchor?.setAttribute("aria-expanded", "false");
    options.onClose?.();
    if (refocus) options.returnFocus?.focus({ preventScroll: true });
  };

  const choices = options.items.some(item => item.checked !== undefined);
  if (choices) menu.classList.add("context-menu-choices");
  const entries = options.items.map(({ text, hint, enabled, separated, checked, run }) => {
    if (separated) {
      const line = document.createElement("div");
      line.className = "context-menu-separator";
      line.setAttribute("role", "separator");
      menu.append(line);
    }
    const item = document.createElement("button");
    item.type = "button";
    item.className = "context-menu-item";
    item.setAttribute("role", checked === undefined ? "menuitem" : "menuitemradio");
    if (checked !== undefined) {
      item.setAttribute("aria-checked", String(checked));
      const mark = document.createElement("span");
      mark.className = "context-menu-check";
      mark.setAttribute("aria-hidden", "true");
      mark.textContent = checked ? "✓" : "";
      item.append(mark);
    }
    item.disabled = !enabled;
    const name = document.createElement("span");
    name.className = "context-menu-text";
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
    const target = event.target as Node;
    if (!menu.contains(target) && !options.anchor?.contains(target)) close(false);
  };
  document.addEventListener("pointerdown", outside, { capture: true, signal: dismiss.signal });
  window.addEventListener("blur", () => close(false), { signal: dismiss.signal });
  window.addEventListener("resize", () => close(false), { signal: dismiss.signal });
  options.signal.addEventListener("abort", () => close(false), { signal: dismiss.signal });

  document.body.append(menu);
  options.anchor?.setAttribute("aria-expanded", "true");
  // Keep the menu on screen.
  const { width, height } = menu.getBoundingClientRect();
  const { x, y } = options;
  const left = options.alignRight ? x - width : x;
  menu.style.left = `${Math.max(4, Math.min(left, innerWidth - width - 4))}px`;
  menu.style.top = `${y + height + 4 > innerHeight ? Math.max(4, y - height) : y}px`;
  // With nothing enabled, focus the menu itself so the keyboard can still close it.
  const first = entries.find((item, index) => !item.disabled && options.items[index].checked) ?? entries.find(item => !item.disabled);
  if (first) first.focus();
  else {
    menu.tabIndex = -1;
    menu.focus();
  }
  return () => close(false);
}
