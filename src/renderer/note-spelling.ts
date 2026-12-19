import { keyMarkerAt, type KeyMode, type Passage, type TimedNote } from "./score.js";

const letters = "CDEFGAB";
const naturalPitches = [0, 2, 4, 5, 7, 9, 11];
const mixolydian = [0, 2, 4, 5, 7, 9, 10];
export const scaleSteps: Record<KeyMode, readonly number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian,
  locrian: [0, 1, 3, 5, 6, 8, 10],
  "phrygian dominant": [0, 1, 4, 5, 7, 8, 10],
  "harmonic minor": [0, 2, 3, 5, 7, 8, 11],
  "melodic minor": [0, 2, 3, 5, 7, 9, 11],
  blues: mixolydian, // The score uses this label for major or dominant blues.
};

/** Pitch class of a tonic or tuning name, with up to one sharp or flat. */
export function pitchClassOf(name: string): number {
  const natural = naturalPitches[letters.indexOf(name[0])];
  const accidental = name[1] === "♯" ? 1 : name[1] === "♭" ? -1 : 0;
  return (natural + accidental + 12) % 12;
}

function pitchOnLetter(pitch: number, letter: number): string {
  // Use the shortest distance from this letter's natural pitch, including across C.
  const alteration = (pitch - naturalPitches[letter] + 18) % 12 - 6;
  const accidental = alteration < 0 ? "♭".repeat(-alteration) : "♯".repeat(alteration);
  return letters[letter] + accidental;
}

/** Spells the notes supported by the key alone. Other pitch classes are left for melodic context. */
function keySpellings(tonic: string | null, mode?: KeyMode): readonly (string | undefined)[] {
  const names = Array<string | undefined>(12).fill(undefined);
  if (tonic === null) return names;

  const root = pitchClassOf(tonic);
  const firstLetter = letters.indexOf(tonic[0]);
  const spellDegree = (step: number, degree: number): void => {
    const pitch = (root + step) % 12;
    const letter = (firstLetter + degree) % letters.length;
    names[pitch] = pitchOnLetter(pitch, letter);
  };
  if (mode) {
    scaleSteps[mode].forEach(spellDegree);
    if (mode === "blues") {
      spellDegree(3, 2);
      spellDegree(6, 4);
    }
  } else {
    // The major and minor scales share these degrees. Either third can color the same tonic.
    spellDegree(0, 0);
    spellDegree(2, 1);
    spellDegree(3, 2);
    spellDegree(4, 2);
    spellDegree(5, 3);
    spellDegree(7, 4);
  }
  return names;
}

type KeyMarker = Passage["keys"][number];

interface PitchRun {
  midi: number;
  key: KeyMarker | undefined;
  first: number;
  last: number;
}

function joinsPhrase(before: TimedNote, after: TimedNote): boolean {
  // A short articulation gap need not break a line. Longer rests end the local comparison.
  const gap = after.start - before.end;
  return gap <= Math.min(before.end - before.start, after.end - after.start) + 1e-9;
}

/** Uses the active key and spells clear chromatic passing notes by the direction of the line. */
export function createNoteSpeller(passage: Passage): (note: TimedNote, key?: KeyMarker) => string {
  const { notes, tuning } = passage;
  const spellings = new Map(passage.keys.map(key => [key, keySpellings(key.tonic, key.mode)]));
  const passingNames = new Map<TimedNote, { key: KeyMarker; name: string }>();
  const runs: PitchRun[] = [];
  notes.forEach((note, index) => {
    const midi = tuning[note.string].midi + note.fret;
    const key = keyMarkerAt(passage, note.start);
    const last = runs[runs.length - 1];
    if (last && last.midi === midi && last.key === key && joinsPhrase(notes[last.last], note)) last.last = index;
    else runs.push({ midi, key, first: index, last: index });
  });

  const connected = (before: PitchRun, after: PitchRun): boolean => joinsPhrase(notes[before.last], notes[after.first]);
  const passingLetter = (index: number): number | undefined => {
    const run = runs[index];
    let previous = runs[index - 1];
    let next = runs[index + 1];
    if (!next || !connected(run, next)) return undefined;
    const beforePrevious = runs[index - 2];
    const afterNext = runs[index + 2];
    // A pedal in a different register can sound between each note of the moving line.
    if (previous.midi === next.midi && Math.abs(previous.midi - run.midi) >= 5 &&
        beforePrevious && afterNext && connected(beforePrevious, previous) && connected(next, afterNext)) {
      previous = beforePrevious;
      next = afterNext;
    }
    const direction = run.midi - previous.midi;
    if (Math.abs(direction) !== 1) return undefined;
    // A single leap in the opposite direction can also interrupt the resolution of a passing note.
    if (next === runs[index + 1] && afterNext && (next.midi - run.midi) * direction <= -5 && connected(next, afterNext)) {
      next = afterNext;
    }
    if (next.midi - run.midi !== direction) return undefined;

    const previousName = (previous.key && spellings.get(previous.key)?.[previous.midi % 12]) ?? notes[previous.last].pitch;
    return letters.indexOf(previousName[0]);
  };

  for (let index = 1; index < runs.length; index++) {
    const run = runs[index];
    const { key, midi, first, last } = run;
    if (!key?.tonic) continue;
    const pitch = midi % 12;
    const root = pitchClassOf(key.tonic);
    // The blues tritone can be a raised fourth in motion or a lowered fifth in its own right.
    const blueFifth = key.mode === "blues" && (pitch - root + 12) % 12 === 6;
    if (spellings.get(key)?.[pitch] && !blueFifth) continue;

    const previous = runs[index - 1];
    if (!connected(previous, run)) continue;
    const next = runs[index + 1];
    // A rising approach to the tonic can start with a leap or end at the clip boundary.
    const leadsToTonic = (pitch + 1) % 12 === root && (next
      ? previous.midi < midi && next.midi === midi + 1 && connected(run, next)
      : previous.midi === midi - 1 && notes[last].end === passage.duration);
    const letter = leadsToTonic ? (letters.indexOf(key.tonic[0]) + 6) % letters.length : passingLetter(index);
    if (letter === undefined) continue;

    const name = pitchOnLetter(pitch, letter);
    if (name.length > 2 && !blueFifth && !leadsToTonic) continue;
    for (let member = first; member <= last; member++) passingNames.set(notes[member], { key, name });
  }

  return (note, key) => {
    const pitch = (tuning[note.string].midi + note.fret) % 12;
    const fromKey = key && spellings.get(key)?.[pitch];
    const passing = passingNames.get(note);
    return passing && passing.key === key ? passing.name : (fromKey ?? note.pitch);
  };
}

// Letters spanned by each interval above a string's pitch. The tritone counts as an augmented fourth.
const intervalLetters = [0, 1, 1, 2, 2, 3, 3, 4, 5, 5, 6, 6];

const accidentals = (name: string): number => name.length - 1;

/** Both names of a pitch class with one sharp or flat, or the natural name alone. */
export function spellingsOf(pitch: number): string[] {
  const names: string[] = [];
  naturalPitches.forEach((natural, letter) => {
    const name = pitchOnLetter(pitch, letter);
    if (natural === pitch) names.push(name);
    else if (name.length === 2 && name !== "E♯" && name !== "B♯" && name !== "F♭" && name !== "C♭") names.push(name);
  });
  return naturalPitches.includes(pitch) ? names.filter(name => name.length === 1) : names;
}

/**
 * Names a tuning the way players do, all in sharps or all in flats, such as E♭ A♭ D♭ G♭ for a half step down or
 * D A D F♯ for open D. Each string is spelled by its interval above the lowest string. Of the lowest string's
 * names, the one giving fewer accidentals wins, and flats win a tie, as in E♭ standard. Spellings that would need
 * E♯, B♯, F♭, C♭, or a double accidental aren't used. For display only: scores keep the Parser's spelling.
 */
export function spellTuning<T extends { name: string; midi: number }>(tuning: readonly T[]): T[] {
  const lowest = tuning.reduce((low, string) => (string.midi < low.midi ? string : low));
  let best: string[] | undefined;
  for (const root of spellingsOf(lowest.midi % 12)) {
    const rootLetter = letters.indexOf(root[0]);
    const names = tuning.map(({ midi }) => {
      const interval = (midi - lowest.midi) % 12;
      return pitchOnLetter(midi % 12, (rootLetter + intervalLetters[interval]) % letters.length);
    });
    if (names.some(name => name.length > 2 || ["E♯", "B♯", "F♭", "C♭"].includes(name))) continue;
    const count = names.reduce((sum, name) => sum + accidentals(name), 0);
    const bestCount = best?.reduce((sum, name) => sum + accidentals(name), 0) ?? Infinity;
    if (count < bestCount || (count === bestCount && root.endsWith("♭"))) best = names;
  }
  return tuning.map((string, index) => ({ ...string, name: best?.[index] ?? string.name }));
}

/** Accidentals in the scale of a key, counting a double sharp or flat as two. */
export function keyAccidentals(tonic: string, mode?: KeyMode): number {
  const root = pitchClassOf(tonic);
  const first = letters.indexOf(tonic[0]);
  return (mode ? scaleSteps[mode] : scaleSteps.major)
    .reduce((sum, step, degree) => sum + accidentals(pitchOnLetter((root + step) % 12, (first + degree) % 7)), 0);
}

/**
 * Names a key's tonic for a pitch class: the spelling whose scale needs fewer sharps or flats, such as D♭ major
 * rather than C♯ major, but C♯ minor rather than D♭ minor. A tie keeps the fretboard's usual name.
 */
export function spellTonic(pitch: number, mode: KeyMode | undefined, usual: string): string {
  const names = spellingsOf(((pitch % 12) + 12) % 12);
  return names.reduce((best, name) => {
    const difference = keyAccidentals(name, mode) - keyAccidentals(best, mode);
    return difference < 0 ? name : best;
  }, names.includes(usual) ? usual : names[0]);
}

/**
 * How hard a name is to read: 0 for a natural, 1 for a sharp or flat, 2 for E♯, B♯, F♭, or C♭, and 3 for a
 * double sharp or flat.
 */
export function spellingEffort(name: string): number {
  if (name.length === 1) return 0;
  if (name.length > 2) return 3;
  return ["E♯", "B♯", "F♭", "C♭"].includes(name) ? 2 : 1;
}

/** How hard a key's scale is to read, by `spellingEffort`, so E♯ or C♭ in the scale counts against it. */
export function keySignatureEffort(tonic: string, mode?: KeyMode): number {
  const root = pitchClassOf(tonic);
  const first = letters.indexOf(tonic[0]);
  return (mode ? scaleSteps[mode] : scaleSteps.major)
    .reduce((sum, step, degree) => sum + spellingEffort(pitchOnLetter((root + step) % 12, (first + degree) % 7)), 0);
}

/** The pitch class and letter of a note name with any number of sharps or flats, such as "F♯", "B♭♭", or "C𝄪". */
function readName(name: string): { letter: number; pitch: number } {
  const letter = letters.indexOf(name[0]);
  let alteration = 0;
  for (const symbol of name.slice(1)) {
    alteration += symbol === "♯" ? 1 : symbol === "♭" ? -1 : symbol === "𝄪" ? 2 : symbol === "𝄫" ? -2 : 0;
  }
  return { letter, pitch: (naturalPitches[letter] + alteration + 120) % 12 };
}

// Semitones in the major or perfect interval for each letter distance: unison, 2nd, 3rd, 4th, 5th, 6th, 7th.
const plainIntervals = [0, 2, 4, 5, 7, 9, 11];
const perfectIntervals = new Set([0, 3, 4]);

/**
 * Names a note by its interval above a key's tonic, within one octave, as players label degrees: R for the root,
 * then P for perfect, M and m for major and minor, and A and d for augmented and diminished (AA and dd for
 * doubly so). The quality follows the note's spelling, so over C, F♯ is A4 and G♭ is d5, and D♯ is A2 where E♭
 * is m3.
 */
export function intervalName(note: string, tonic: string): string {
  const from = readName(tonic);
  const to = readName(note);
  const span = (to.letter - from.letter + 7) % 7;
  const semitones = (to.pitch - from.pitch + 12) % 12;
  // How far the note is from the major or perfect interval, from -6 to 5 so a wrap past the octave counts back.
  const offset = (semitones - plainIntervals[span] + 18) % 12 - 6;
  const number = span + 1;
  if (span === 0 && offset === 0) return "R";
  let quality: string;
  if (perfectIntervals.has(span)) {
    quality = offset === 0 ? "P" : offset > 0 ? "A".repeat(offset) : "d".repeat(-offset);
  } else {
    quality = offset === 0 ? "M" : offset === -1 ? "m" : offset > 0 ? "A".repeat(offset) : "d".repeat(-offset - 1);
  }
  return quality + number;
}
