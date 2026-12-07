// Matches the library's limits for an edit (minEditedBpm and maxBpm in library.cts).
export const minBpm = 20;
export const maxBpm = 300;

// Pixels of vertical drag per step, and how long arrow-key nudges wait before saving as one edit.
const dragPixelsPerStep = 4;
const nudgeSaveDelayMs = 600;

const round = (bpm: number): number => Math.round(bpm * 100) / 100;
const clamp = (bpm: number): number => Math.min(maxBpm, Math.max(minBpm, bpm));

/** "126" for a whole number and "81.4" for a fraction, never "126.00". */
export function formatBpm(bpm: number): string {
  return String(round(bpm));
}

/**
 * Moves a BPM by whole steps (tenths when fine), landing on the step grid: from 81.4, one step up is 82 and one
 * down is 81, so dragging or nudging always reaches round numbers.
 */
export function stepBpm(bpm: number, steps: number, fine = false): number {
  if (steps === 0) return bpm;
  const size = fine ? 0.1 : 1;
  const units = bpm / size;
  const base = steps > 0 ? Math.floor(units + 1e-9) : Math.ceil(units - 1e-9);
  return clamp(round((base + steps) * size));
}

/** Reads a typed BPM such as "82", "81.4", or "120 bpm", rounded to two decimals. Undefined if out of range. */
export function parseBpm(text: string): number | undefined {
  const match = /^\s*(\d+(?:\.\d*)?|\.\d+)\s*(?:bpm)?\s*$/i.exec(text);
  if (!match) return undefined;
  const bpm = round(Number(match[1]));
  return bpm >= minBpm && bpm <= maxBpm ? bpm : undefined;
}

export interface TempoFieldOptions {
  input: HTMLInputElement;
  signal: AbortSignal;
  announce(message: string, visible?: boolean): void;
  /**
   * Which tempo an edit changes: the one under the playhead when the edit starts, by dragging, typing, or nudging.
   * Read once per edit, so playback crossing into another tempo before the edit is saved doesn't move it there.
   */
  target(): number;
  /**
   * Saves a new BPM for the tempo the edit started on. Missing when the library is unavailable, which makes the
   * field read-only.
   */
  commit?(bpm: number, target: number): void;
  /** Opens the field's right-click menu at a point in the window. Missing when the field is read-only. */
  openMenu?(x: number, y: number): void;
}

export interface TempoField {
  /** Shows the tempo under the playhead, unless the player is in the middle of changing it. */
  show(bpm: number): void;
}

/**
 * The tempo readout, which works like a DAW's tempo field: drag up or down to change it (tenths with Shift), click
 * to type a value, and use the arrow keys to nudge it (Page Up and Page Down for 10). Enter or leaving the field
 * saves what was typed, and Escape puts the tempo back. Right-click opens a menu, for resetting to researched tempos.
 */
export function mountTempoField(options: TempoFieldOptions): TempoField {
  const { input, signal } = options;
  const editable = Boolean(options.commit);
  let shown = 0;
  let editing = false;
  let drag: { pointerId: number; startY: number; start: number; moved: boolean } | undefined;
  let nudgeTimer = 0;
  // The tempo being edited and its BPM when the edit started.
  let edit: { target: number; bpm: number } | undefined;

  input.disabled = false;
  input.readOnly = !editable;
  input.setAttribute("aria-valuemin", String(minBpm));
  input.setAttribute("aria-valuemax", String(maxBpm));

  function display(bpm: number): void {
    const text = formatBpm(bpm);
    if (input.value === text) return;
    input.value = text;
    input.setAttribute("aria-valuenow", text);
    input.setAttribute("aria-valuetext", `${text} BPM`);
  }

  // Called every frame while playing, so it only touches the page when the text changes.
  function show(bpm: number): void {
    shown = bpm;
    if (editing || drag) return;
    // Opened for typing but not changed yet: keep the new tempo selected, so typing replaces it.
    const selected = document.activeElement === input && input.selectionStart === 0 && input.selectionEnd === input.value.length;
    const before = input.value;
    display(bpm);
    if (selected && input.value !== before) input.select();
  }

  /** Notes which tempo an edit is for, unless one is already under way. */
  function begin(): void {
    edit ??= { target: options.target(), bpm: shown };
  }

  /** Ends an edit without saving, showing the tempo under the playhead again. */
  function cancel(): void {
    window.clearTimeout(nudgeTimer);
    editing = false;
    edit = undefined;
    display(shown);
  }

  function save(bpm: number | undefined): void {
    const started = edit ?? { target: options.target(), bpm: shown };
    cancel();
    if (bpm === undefined) {
      options.announce(`Enter a tempo from ${minBpm} to ${maxBpm} BPM.`, true);
      return;
    }
    display(bpm);
    if (bpm !== started.bpm) options.commit?.(bpm, started.target);
  }

  function nudge(steps: number, fine: boolean): void {
    begin();
    const current = parseBpm(input.value) ?? edit!.bpm;
    editing = true;
    display(stepBpm(current, steps, fine));
    window.clearTimeout(nudgeTimer);
    nudgeTimer = window.setTimeout(() => save(parseBpm(input.value)), nudgeSaveDelayMs);
  }

  if (editable) {
    input.addEventListener("pointerdown", event => {
      // Once the field is focused for typing, a click places the caret as usual.
      if (event.button !== 0 || document.activeElement === input) return;
      event.preventDefault();
      begin();
      input.setPointerCapture(event.pointerId);
      drag = { pointerId: event.pointerId, startY: event.clientY, start: shown, moved: false };
      input.classList.add("dragging");
    }, { signal });

    input.addEventListener("pointermove", event => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      const distance = drag.startY - event.clientY;
      if (!drag.moved && Math.abs(distance) < 3) return;
      drag.moved = true;
      display(stepBpm(drag.start, Math.round(distance / dragPixelsPerStep), event.shiftKey));
    }, { signal });

    const endDrag = (event: PointerEvent): void => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      const { moved } = drag;
      drag = undefined;
      input.classList.remove("dragging");
      if (event.type === "pointercancel") cancel();
      else if (moved) save(parseBpm(input.value));
      else {
        // A click without a drag opens the field for typing. Until a key changes it, the field follows the
        // playhead, and the first change picks the tempo shown.
        edit = undefined;
        input.focus();
        input.select();
      }
    };
    input.addEventListener("pointerup", endDrag, { signal });
    input.addEventListener("pointercancel", endDrag, { signal });

    input.addEventListener("input", () => {
      window.clearTimeout(nudgeTimer);
      begin();
      editing = true;
    }, { signal });

    input.addEventListener("keydown", event => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const steps = { ArrowUp: 1, ArrowDown: -1, PageUp: 10, PageDown: -10 }[event.key];
      if (steps !== undefined) {
        event.preventDefault();
        nudge(steps, event.shiftKey && Math.abs(steps) === 1);
      } else if (event.key === "Enter") {
        event.preventDefault();
        save(parseBpm(input.value));
        input.select();
      } else if (event.key === "Escape") {
        event.preventDefault();
        cancel();
        input.blur();
      }
    }, { signal });

    input.addEventListener("blur", () => {
      if (editing) save(parseBpm(input.value));
    }, { signal });

    input.addEventListener("contextmenu", event => {
      if (!options.openMenu) return;
      event.preventDefault();
      // The menu replaces whatever was being typed or nudged.
      cancel();
      // A keyboard-opened menu has no pointer position, so anchor it to the field.
      const box = input.getBoundingClientRect();
      const fromKeyboard = event.clientX === 0 && event.clientY === 0;
      options.openMenu(fromKeyboard ? box.left : event.clientX, fromKeyboard ? box.bottom + 4 : event.clientY);
    }, { signal });
  }

  signal.addEventListener("abort", () => window.clearTimeout(nudgeTimer));
  return { show };
}
