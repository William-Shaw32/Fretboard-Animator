/**
 * Stepping through a passage note by note while paused: the arrow keys move the playhead to the start of the next
 * or previous note, skipping rests, and that note sounds once. Notes that start together are one step.
 */

/** A note's place in time, in seconds. */
export interface NoteTime {
  start: number;
  end: number;
}

/** The stretch a loop repeats, in seconds. */
export interface StepLoop {
  start: number;
  end: number;
}

// Positions this close count as the same moment, so rounding in tick-to-seconds conversions can't skip a note.
const epsilon = 1e-6;

/**
 * The index of the note to step to from a position, `direction` 1 for the next note and -1 for the previous one,
 * or undefined at either end of the passage. Notes must be in order of start time.
 *
 * Paused partway through a note, stepping back goes to that note's own start first. With a loop and the position
 * inside it, stepping stays among the notes that start in the loop, wrapping from its last note to its first and
 * back, as playback does.
 */
export function stepNote(
  notes: readonly NoteTime[], position: number, direction: 1 | -1, loop?: StepLoop,
): number | undefined {
  const inLoop = loop !== undefined && position >= loop.start - epsilon && position < loop.end - epsilon;
  let first = 0;
  let last = notes.length - 1;
  if (inLoop) {
    while (first <= last && notes[first].start < loop.start - epsilon) first++;
    while (last >= first && notes[last].start >= loop.end - epsilon) last--;
  }
  if (first > last) return undefined;
  if (direction === 1) {
    for (let index = first; index <= last; index++) if (notes[index].start > position + epsilon) return index;
    return inLoop ? first : undefined;
  }
  for (let index = last; index >= first; index--) {
    if (notes[index].start < position - epsilon) return firstAt(notes, index, first);
  }
  return inLoop ? firstAt(notes, last, first) : undefined;
}

/** The first of the notes that start with the one at `index`, so a chord is entered at its first note. */
function firstAt(notes: readonly NoteTime[], index: number, floor: number): number {
  let at = index;
  while (at > floor && Math.abs(notes[at - 1].start - notes[index].start) <= epsilon) at--;
  return at;
}

/**
 * What a step sounds: the note at `index` for its written length, cut where the next note starts if that comes
 * sooner, as it would be in playback. Notes that start with it sound with it.
 */
export function stepSpan(notes: readonly NoteTime[], index: number): NoteTime {
  const { start } = notes[index];
  let end = notes[index].end;
  let next = index + 1;
  while (next < notes.length && notes[next].start <= start + epsilon) {
    end = Math.max(end, notes[next].end);
    next++;
  }
  if (next < notes.length) end = Math.min(end, notes[next].start);
  return { start, end: Math.max(start, end) };
}
