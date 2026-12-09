import { openContextMenu, type MenuItem } from "./context-menu.js";
import type { EditHistory, HistoryStep } from "./edit-history.js";
import type { SectionEdit } from "./library-view.js";
import type { LoopRange } from "./loop-range.js";
import type { Passage } from "./score.js";
import { snapTick } from "./timeline.js";

// Matches the library's limit (maxSectionLabelLength in library.cts), so the field stops where a save would fail.
const maxSectionLabelLength = 80;

export interface SectionStripOptions {
  passage: Passage;
  container: HTMLElement;
  signal: AbortSignal;
  seek(seconds: number, label: string): void;
  announce(message: string, visible?: boolean): void;
  /** Saves edited sections to the library. Missing when the library is unavailable, which makes the strip read-only. */
  save?(sections: SectionEdit[]): Promise<void>;
  /** The open animation's undo history, shared with tempo edits. */
  history: EditHistory;
  /** The sections as researched, before any edits in the player, for resetting them. */
  researched?: Promise<SectionEdit[] | undefined>;
  /** Loops a section, or with `extend`, widens the loop to take it in. */
  loop(index: number, extend: boolean): void;
  /** The current loop, for the menu. */
  loopRange(): LoopRange | undefined;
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
  /** Highlights the section under the playhead. */
  update(position: number): void;
  /** Puts back sections from the undo history. */
  restore(sections: SectionEdit[], step: "undo" | "redo"): Promise<void>;
}

/**
 * The strip of song sections under the scrubber. Sections cover the song with no gaps: each runs from its start to
 * the next section's start. Click to jump, Shift-click to loop (or widen the loop to take it in), double-click to
 * rename, right-click for Rename, Split at playhead, Delete, the loop options, and a reset of every section to the
 * researched ones. Drag a boundary to move it (snapping to bars, or beats with
 * Shift). Every edit saves at once, and goes in the shared undo history.
 */
export function mountSectionStrip(options: SectionStripOptions): SectionStrip {
  const { passage, container, signal } = options;
  const { timing } = passage;
  const editable = Boolean(options.save);
  const { history } = options;
  let buttons: HTMLButtonElement[] = [];
  let boundaries: HTMLElement[] = [];
  let shown = -2;
  let lastPosition = 0;
  let closeMenu: (() => void) | undefined;
  let researched: SectionEdit[] | undefined;
  void options.researched?.then(sections => {
    researched = sections?.length ? sections : undefined;
  });
  const measure = document.createElement("canvas").getContext("2d")!;

  const edits = (): SectionEdit[] => passage.sections.map(({ label, startTick }) => ({ label, startTick }));
  const endOf = (index: number, sections: readonly SectionEdit[] = passage.sections): number =>
    sections[index + 1]?.startTick ?? timing.totalTicks;
  const describe = (tick: number): string => {
    const index = timing.barIndexAtTick(tick);
    const beat = 1 + (tick - timing.bars[index].startTick) / passage.ticksPerBeat;
    return `Bar ${index + 1}${beat === 1 ? "" : `, beat ${beat}`}`;
  };

  function setSections(sections: readonly SectionEdit[]): void {
    passage.sections = sections.map(({ label, startTick }) => ({ label, startTick, startSeconds: timing.secondsAtTick(startTick) }));
    draw();
  }

  function layout(sections: readonly SectionEdit[] = passage.sections): void {
    sections.forEach(({ startTick }, index) => {
      const left = `${100 * timing.secondsAtTick(startTick) / passage.duration}%`;
      const end = timing.secondsAtTick(endOf(index, sections));
      buttons[index].style.left = left;
      buttons[index].style.right = `${100 * (1 - end / passage.duration)}%`;
      const boundary = boundaries[index - 1];
      if (boundary) boundary.style.left = left;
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
      button.title = editable
        ? `${section.label}\nShift-click to loop · double-click to rename · right-click for options`
        : `${section.label}\nShift-click to loop · right-click for options`;
      button.setAttribute("aria-label", `Jump to ${section.label}`);
      if (editable) button.setAttribute("aria-keyshortcuts", "F2 Delete");
      const label = document.createElement("span");
      label.className = "section-marker-label";
      label.textContent = section.label;
      button.append(label);
      button.addEventListener("click", event => {
        if (event.shiftKey) {
          options.loop(index, true);
          return;
        }
        const { startSeconds, label: name } = passage.sections[index];
        options.seek(startSeconds, name);
      }, { signal });
      button.addEventListener("contextmenu", event => {
        event.preventDefault();
        // A keyboard-opened menu has no pointer position, so anchor it to the section.
        const box = button.getBoundingClientRect();
        const fromKeyboard = event.clientX === 0 && event.clientY === 0;
        openMenu(index, fromKeyboard ? box.left + 8 : event.clientX, fromKeyboard ? box.bottom : event.clientY);
      }, { signal });
      if (editable) {
        button.addEventListener("dblclick", () => startRename(index), { signal });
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
    // Their font weight changed, so their names may fit differently.
    fitLabel(shown);
    fitLabel(section);
    shown = section;
  }

  /** Shows the edit at once, saves it, and puts the old sections back if the library can't save it. */
  async function commit(next: SectionEdit[], message: string, step: HistoryStep = "edit"): Promise<void> {
    if (history.busy || !options.save) {
      if (step !== "edit") history.failed({ kind: "sections", sections: next }, step);
      return;
    }
    history.busy = true;
    const previous = edits();
    setSections(next);
    try {
      await options.save(next);
      if (signal.aborted) return;
      history.saved({ kind: "sections", sections: previous }, step);
      options.announce(message);
    } catch (error) {
      console.error("Could not save the sections.", error);
      if (signal.aborted) return;
      history.failed({ kind: "sections", sections: next }, step);
      setSections(previous);
      options.announce("Couldn't save the change to the sections. The library wasn't changed.", true);
    } finally {
      history.busy = false;
    }
  }

  function startRename(index: number, original = passage.sections[index].label): void {
    if (history.busy || !editable) return;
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
    const tick = snapTick(passage, lastPosition);
    return tick !== undefined && tick > startTick && tick < endOf(index) ? tick : undefined;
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
    if (history.busy) return;
    const section = passage.sections[index];
    const canSplit = splitTick(index) !== undefined;
    const loop = options.loopRange();
    const looped = loop?.enabled && loop.startTick === section.startTick && loop.endTick === endOf(index);
    const inside = loop?.enabled && loop.startTick <= section.startTick && loop.endTick >= endOf(index);
    const editItems: MenuItem[] = editable ? [
      { text: "Rename", hint: "F2", enabled: true, run: () => startRename(index) },
      {
        text: "Split at playhead",
        hint: canSplit ? describe(splitTick(index)!) : "Move the playhead into this section",
        enabled: canSplit,
        run: () => void split(index),
      },
      { text: "Delete", hint: "Del", enabled: passage.sections.length > 1, run: () => deleteSection(index) },
    ] : [];
    const loopItems: MenuItem[] = [
      {
        text: "Loop this section",
        hint: looped ? "Looping" : "",
        enabled: !looped,
        separated: editItems.length > 0,
        run: () => options.loop(index, false),
      },
      { text: "Add to loop", hint: "Shift+click", enabled: Boolean(loop?.enabled && !inside), run: () => options.loop(index, true) },
    ];
    closeMenu = openContextMenu({
      label: `${section.label} options`,
      items: [
        ...editItems,
        ...loopItems,
        // Not just this section: puts back every section as researched.
        ...editable ? [{
          text: "Reset song sections to researched default",
          enabled: researched !== undefined && JSON.stringify(researched) !== JSON.stringify(edits()),
          separated: true,
          run: () => void commit(researched!.map(section => ({ ...section })), "Song sections reset to the researched default."),
        }] : [],
      ],
      x,
      y,
      signal,
      returnFocus: buttons[index],
    });
  }

  function createBoundary(index: number): HTMLElement {
    const handle = document.createElement("div");
    handle.className = "section-boundary";
    handle.title = "Drag to move this boundary. Hold Shift to snap to beats.";
    handle.addEventListener("pointerdown", event => {
      if (event.button !== 0 || history.busy) return;
      event.preventDefault();
      closeMenu?.();
      handle.setPointerCapture(event.pointerId);
      handle.classList.add("dragging");
      const original = edits();
      let tick = original[index].startTick;
      const move = (moveEvent: PointerEvent): void => {
        const box = container.getBoundingClientRect();
        const raw = (moveEvent.clientX - box.left) / box.width * passage.duration;
        // Stay inside the neighbouring sections, on the nearest allowed bar or beat.
        const snapped = snapTick(passage, raw, moveEvent.shiftKey, original[index - 1].startTick + 1, endOf(index, original) - 1);
        if (snapped === undefined) return;
        tick = snapped;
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

  const resize = new ResizeObserver(() => buttons.forEach((_, index) => fitLabel(index)));
  resize.observe(container);
  signal.addEventListener("abort", () => resize.disconnect());
  draw();
  return {
    update,
    restore: (sections, step) => commit(sections, step === "redo" ? "Redid the section change." : "Undid the section change.", step),
  };
}
