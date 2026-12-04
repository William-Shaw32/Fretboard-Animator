import type { SectionEdit } from "./library-view.js";
import type { Passage } from "./score.js";

// Matches the library's limit (maxSectionLabelLength in library.cts), so the field stops where a save would fail.
const maxSectionLabelLength = 80;

export interface SectionStripOptions {
  passage: Passage;
  container: HTMLElement;
  readout: HTMLElement;
  readoutGroup: HTMLElement;
  signal: AbortSignal;
  seek(seconds: number, label: string): void;
  announce(message: string, visible?: boolean): void;
  /** Saves edited sections to the library. Missing when the library is unavailable, which makes the strip read-only. */
  save?(sections: SectionEdit[]): Promise<void>;
}

/**
 * Shortens a section name to fit, cutting from the middle so a short ending that tells similar sections apart
 * survives: "Chorus 3" becomes "Chor… 3" and "Guitar Solo B" becomes "Guitar So… B". A name without such an ending
 * is cut at the end instead. `fits` says whether a candidate fits the space.
 */
export function shortenLabel(name: string, fits: (text: string) => boolean): string {
  if (fits(name)) return name;
  // A last word of up to three characters, such as 3, B, IV, or 2b, is worth keeping.
  const ending = /\s(\S{1,3})$/.exec(name);
  const tail = ending && ending.index > 0 ? ` ${ending[1]}` : "";
  const head = tail ? name.slice(0, ending!.index) : name;
  for (let length = head.length - 1; length >= 1; length--) {
    const candidate = `${head.slice(0, length).trimEnd()}…${tail}`;
    if (fits(candidate)) return candidate;
  }
  // Too narrow for any of the head: keep the ending if it fits, else let the strip clip the text.
  return tail && fits(`…${tail}`) ? `…${tail}` : `${head.slice(0, 1)}…`;
}

export interface SectionStrip {
  /** Highlights the section under the playhead and names it in the readout. */
  update(position: number): void;
}

/**
 * The strip of song sections under the scrubber. Sections cover the song with no gaps: each runs from its start to
 * the next section's start. Click to jump, double-click to rename, right-click for Rename, Split at playhead, and Delete, drag a boundary to
 * move it (snapping to bars, or beats with Shift), and Ctrl+Z / Ctrl+Y to undo and redo. Every edit saves at once.
 */
export function mountSectionStrip(options: SectionStripOptions): SectionStrip {
  const { passage, container, readout, readoutGroup, signal } = options;
  const ticksPerBar = passage.beatsPerBar * passage.ticksPerBeat;
  const totalTicks = passage.bars.length * ticksPerBar;
  const tickDuration = 60 / passage.bpm / passage.ticksPerBeat;
  const editable = Boolean(options.save);
  const undoStack: SectionEdit[][] = [];
  const redoStack: SectionEdit[][] = [];
  let buttons: HTMLButtonElement[] = [];
  let boundaries: HTMLElement[] = [];
  let shown = -2;
  let lastPosition = 0;
  let busy = false;
  let closeMenu: (() => void) | undefined;
  const measure = document.createElement("canvas").getContext("2d")!;

  const edits = (): SectionEdit[] => passage.sections.map(({ label, startTick }) => ({ label, startTick }));
  const endOf = (index: number, sections: readonly SectionEdit[] = passage.sections): number =>
    sections[index + 1]?.startTick ?? totalTicks;
  const describe = (tick: number): string => {
    const beat = 1 + (tick % ticksPerBar) / passage.ticksPerBeat;
    return `Bar ${Math.floor(tick / ticksPerBar) + 1}${beat === 1 ? "" : `, beat ${beat}`}`;
  };

  function setSections(sections: readonly SectionEdit[]): void {
    passage.sections = sections.map(({ label, startTick }) => ({ label, startTick, startSeconds: startTick * tickDuration }));
    draw();
  }

  function layout(sections: readonly SectionEdit[] = passage.sections): void {
    sections.forEach(({ startTick }, index) => {
      buttons[index].style.left = `${100 * (startTick / totalTicks)}%`;
      buttons[index].style.right = `${100 * ((totalTicks - endOf(index, sections)) / totalTicks)}%`;
      if (index > 0) boundaries[index - 1].style.left = `${100 * (startTick / totalTicks)}%`;
    });
    buttons.forEach((_, index) => fitLabel(index));
  }

  /** Shows as much of a section's name as fits its width, keeping a short ending such as "3" or "B". */
  function fitLabel(index: number): void {
    const label = buttons[index]?.querySelector<HTMLElement>(".section-marker-label");
    const name = passage.sections[index]?.label;
    if (!label || name === undefined) return;
    const room = label.clientWidth;
    // The current section is bold, so measure in the label's own font.
    measure.font = getComputedStyle(label).font;
    const text = shortenLabel(name, candidate => measure.measureText(candidate).width <= room + 0.5);
    if (label.textContent !== text) label.textContent = text;
  }

  function draw(): void {
    closeMenu?.();
    const focusedIndex = buttons.indexOf(document.activeElement as HTMLButtonElement);
    buttons = passage.sections.map((section, index) => {
      const button = document.createElement("button");
      button.className = "section-marker";
      button.type = "button";
      button.title = editable ? `${section.label}\nDouble-click to rename · right-click for options` : section.label;
      button.setAttribute("aria-label", `Jump to ${section.label}`);
      if (editable) button.setAttribute("aria-keyshortcuts", "F2 Delete");
      const label = document.createElement("span");
      label.className = "section-marker-label";
      label.textContent = section.label;
      button.append(label);
      button.addEventListener("click", () => {
        const { startSeconds, label: name } = passage.sections[index];
        options.seek(startSeconds, name);
      }, { signal });
      if (editable) {
        button.addEventListener("dblclick", () => startRename(index), { signal });
        button.addEventListener("contextmenu", event => {
          event.preventDefault();
          // A keyboard-opened menu has no pointer position, so anchor it to the section.
          const box = button.getBoundingClientRect();
          const fromKeyboard = event.clientX === 0 && event.clientY === 0;
          openMenu(index, fromKeyboard ? box.left + 8 : event.clientX, fromKeyboard ? box.bottom : event.clientY);
        }, { signal });
        button.addEventListener("keydown", event => {
          if (event.key === "F2") startRename(index);
          else if (event.key === "Delete") deleteSection(index);
          else return;
          event.preventDefault();
        }, { signal });
      }
      return button;
    });
    boundaries = editable ? passage.sections.slice(1).map((_, i) => createBoundary(i + 1)) : [];
    container.replaceChildren(...buttons, ...boundaries);
    container.hidden = passage.sections.length === 0;
    readoutGroup.hidden = passage.sections.length === 0;
    layout();
    shown = -2;
    update(lastPosition);
    if (focusedIndex >= 0) buttons[Math.min(focusedIndex, buttons.length - 1)]?.focus({ preventScroll: true });
  }

  function update(position: number): void {
    lastPosition = position;
    // The current section is the last one that has started. Before the first marker there is none.
    let section = -1;
    while (section + 1 < passage.sections.length && passage.sections[section + 1].startSeconds <= position + 1e-9) section++;
    if (shown === section) return;
    buttons[shown]?.removeAttribute("aria-current");
    buttons[section]?.setAttribute("aria-current", "true");
    readout.textContent = passage.sections[section]?.label ?? "—";
    // Their font weight changed, so their names may fit differently.
    fitLabel(shown);
    fitLabel(section);
    shown = section;
  }

  /** Shows the edit at once, saves it, and puts the old sections back if the library can't save it. */
  async function commit(next: SectionEdit[], message: string, history: "edit" | "undo" | "redo" = "edit"): Promise<void> {
    if (busy || !options.save) return;
    busy = true;
    const previous = edits();
    setSections(next);
    try {
      await options.save(next);
      if (signal.aborted) return;
      if (history === "undo") redoStack.push(previous);
      else {
        undoStack.push(previous);
        if (history === "edit") redoStack.length = 0;
      }
      options.announce(message);
    } catch (error) {
      console.error("Could not save the sections.", error);
      if (signal.aborted) return;
      if (history === "undo") undoStack.push(next);
      if (history === "redo") redoStack.push(next);
      setSections(previous);
      options.announce("Couldn't save the change to the sections. The library wasn't changed.", true);
    } finally {
      busy = false;
    }
  }

  function startRename(index: number, original = passage.sections[index].label): void {
    if (busy || !editable) return;
    closeMenu?.();
    const section = passage.sections[index];
    const button = buttons[index];
    const input = document.createElement("input");
    input.type = "text";
    input.className = "section-rename";
    input.value = section.label;
    input.maxLength = maxSectionLabelLength;
    input.spellcheck = false;
    input.setAttribute("aria-label", `Rename ${section.label}`);
    // The field covers exactly the section, so it stays the size the name will have once saved.
    input.style.width = `${button.offsetWidth}px`;
    input.style.left = `${button.offsetLeft}px`;
    button.classList.add("renaming");
    container.append(input);
    input.focus();
    input.select();

    let finished = false;
    const finish = (save: boolean, refocus: boolean): void => {
      if (finished) return;
      finished = true;
      const name = input.value.trim();
      input.remove();
      button.classList.remove("renaming");
      if (refocus) button.focus({ preventScroll: true });
      if (!save || !name || name === section.label) return;
      const next = edits();
      next[index] = { ...next[index], label: name };
      void commit(next, `Renamed ${original} to ${name}.`);
    };
    input.addEventListener("keydown", event => {
      event.stopPropagation();
      if (event.key === "Enter") finish(true, true);
      else if (event.key === "Escape") finish(false, true);
      else return;
      event.preventDefault();
    }, { signal });
    input.addEventListener("blur", () => finish(true, false), { signal });
  }

  /** Where Split at playhead would cut this section: the barline nearest the playhead, strictly inside the section. */
  function splitTick(index: number): number | undefined {
    const { startTick } = passage.sections[index];
    const tick = Math.round(lastPosition / tickDuration / ticksPerBar) * ticksPerBar;
    return tick > startTick && tick < endOf(index) ? tick : undefined;
  }

  async function split(index: number): Promise<void> {
    const tick = splitTick(index);
    if (tick === undefined) return;
    const next = edits();
    const { label } = next[index];
    next.splice(index + 1, 0, { label, startTick: tick });
    await commit(next, `Split ${label} at ${describe(tick).toLowerCase()}.`);
    // Name the new second half straight away. Escape keeps the copied name.
    if (passage.sections[index + 1]?.startTick === tick) startRename(index + 1, label);
  }

  function deleteSection(index: number): void {
    if (passage.sections.length < 2) return;
    const next = edits();
    const { label } = next[index];
    if (index === 0) {
      // The first section has nothing before it, so the next section stretches back to the start.
      next.splice(0, 2, { label: next[1].label, startTick: next[0].startTick });
      void commit(next, `Deleted ${label}. ${next[0].label} now starts at the beginning.`);
    } else {
      // Otherwise the section before plays on through it.
      next.splice(index, 1);
      void commit(next, `Deleted ${label}. ${next[index - 1].label} now continues through it.`);
    }
  }

  function openMenu(index: number, x: number, y: number): void {
    closeMenu?.();
    if (busy) return;
    const section = passage.sections[index];
    const menu = document.createElement("div");
    menu.className = "section-menu";
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", `${section.label} options`);
    const canSplit = splitTick(index) !== undefined;
    const items: [string, string | undefined, boolean, () => void][] = [
      ["Rename", "F2", true, () => startRename(index)],
      ["Split at playhead", canSplit ? describe(splitTick(index)!) : "Move the playhead into this section", canSplit, () => void split(index)],
      ["Delete", "Del", passage.sections.length > 1, () => deleteSection(index)],
    ];
    const entries = items.map(([text, hint, enabled, run]) => {
      const item = document.createElement("button");
      item.type = "button";
      item.className = "section-menu-item";
      item.setAttribute("role", "menuitem");
      item.disabled = !enabled;
      const name = document.createElement("span");
      name.textContent = text;
      item.append(name);
      if (hint) {
        const detail = document.createElement("span");
        detail.className = "section-menu-hint";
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

    const dismiss = new AbortController();
    const close = (refocus: boolean): void => {
      dismiss.abort();
      menu.remove();
      closeMenu = undefined;
      if (refocus) buttons[index]?.focus({ preventScroll: true });
    };
    closeMenu = () => close(false);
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
    signal.addEventListener("abort", () => close(false), { signal: dismiss.signal });

    document.body.append(menu);
    // Keep the menu on screen.
    const { width, height } = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(4, Math.min(x, innerWidth - width - 4))}px`;
    menu.style.top = `${y + height + 4 > innerHeight ? Math.max(4, y - height) : y}px`;
    entries.find(item => !item.disabled)?.focus();
  }

  function createBoundary(index: number): HTMLElement {
    const handle = document.createElement("div");
    handle.className = "section-boundary";
    handle.title = "Drag to move this boundary. Hold Shift to snap to beats.";
    handle.addEventListener("pointerdown", event => {
      if (event.button !== 0 || busy) return;
      event.preventDefault();
      closeMenu?.();
      handle.setPointerCapture(event.pointerId);
      handle.classList.add("dragging");
      const original = edits();
      let tick = original[index].startTick;
      const move = (moveEvent: PointerEvent): void => {
        const box = container.getBoundingClientRect();
        const raw = (moveEvent.clientX - box.left) / box.width * totalTicks;
        const unit = moveEvent.shiftKey ? passage.ticksPerBeat : ticksPerBar;
        // Stay inside the neighbouring sections, on the nearest allowed bar or beat.
        const lowest = Math.ceil((original[index - 1].startTick + 1) / unit) * unit;
        const highest = Math.floor((endOf(index, original) - 1) / unit) * unit;
        if (lowest > highest) return;
        tick = Math.min(highest, Math.max(lowest, Math.round(raw / unit) * unit));
        const preview = original.map((section, i) => i === index ? { ...section, startTick: tick } : section);
        layout(preview);
        handle.dataset.position = describe(tick);
      };
      const finish = (keep: boolean): void => {
        drag.abort();
        handle.classList.remove("dragging");
        delete handle.dataset.position;
        if (!keep || tick === original[index].startTick) {
          layout();
          return;
        }
        const next = original.map((section, i) => i === index ? { ...section, startTick: tick } : section);
        void commit(next, `${next[index].label} now starts at ${describe(tick).toLowerCase()}.`);
      };
      const drag = new AbortController();
      handle.dataset.position = describe(tick);
      handle.addEventListener("pointermove", move, { signal: drag.signal });
      handle.addEventListener("pointerup", () => finish(true), { signal: drag.signal });
      handle.addEventListener("pointercancel", () => finish(false), { signal: drag.signal });
      window.addEventListener("keydown", keyEvent => {
        if (keyEvent.key !== "Escape") return;
        keyEvent.preventDefault();
        finish(false);
      }, { signal: drag.signal });
    }, { signal });
    return handle;
  }

  if (editable) {
    document.addEventListener("keydown", event => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const target = event.target instanceof HTMLElement ? event.target : undefined;
      if (target?.closest("input:not([type=range]), textarea, [contenteditable]")) return;
      const key = event.key.toLowerCase();
      const redo = key === "y" || (key === "z" && event.shiftKey);
      if (key !== "z" && key !== "y") return;
      event.preventDefault();
      if (busy) return;
      const stack = redo ? redoStack : undoStack;
      const sections = stack.pop();
      if (!sections) {
        options.announce(redo ? "Nothing to redo." : "Nothing to undo.");
        return;
      }
      void commit(sections, redo ? "Redid the section change." : "Undid the section change.", redo ? "redo" : "undo");
    }, { signal });
  }

  const resize = new ResizeObserver(() => buttons.forEach((_, index) => fitLabel(index)));
  resize.observe(container);
  signal.addEventListener("abort", () => resize.disconnect());
  draw();
  return { update };
}
