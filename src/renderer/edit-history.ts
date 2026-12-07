import type { SectionEdit, TempoEdit } from "./library-view.js";

/**
 * A saved state to go back to: the sections before a section edit, or the BPMs of the tempos a tempo edit or reset
 * changed.
 */
export type ScoreEdit =
  | { kind: "sections"; sections: SectionEdit[] }
  | { kind: "tempo"; tempos: TempoEdit[] };

export type HistoryStep = "edit" | "undo" | "redo";

/**
 * One undo history for every edit to the open animation, kept across the reloads a tempo change causes and
 * cleared when another animation is opened. Only one edit saves at a time.
 */
export class EditHistory {
  readonly undo: ScoreEdit[] = [];
  readonly redo: ScoreEdit[] = [];
  busy = false;

  /** Records the state an edit replaced, once the edit has saved. */
  saved(previous: ScoreEdit, step: HistoryStep): void {
    if (step === "undo") this.redo.push(previous);
    else {
      this.undo.push(previous);
      if (step === "edit") this.redo.length = 0;
    }
  }

  /** Puts an undo or redo back on its stack when it couldn't be saved. */
  failed(attempted: ScoreEdit, step: HistoryStep): void {
    if (step === "undo") this.undo.push(attempted);
    if (step === "redo") this.redo.push(attempted);
  }
}
