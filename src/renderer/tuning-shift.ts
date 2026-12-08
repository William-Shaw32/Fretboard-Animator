import { pitchClassOf, spellTonic, spellTuning } from "./note-spelling.js";
import { keyLabel, pitchNames, type KeyMode, type Passage } from "./score.js";

// How far the player can retune. Further than this, strings are too slack or too tight to play.
export const maxTuningShift = 6;

/**
 * Moves a key's tonic such as "E♭" or "F♯" by semitones. It's spelled so the key needs the fewest sharps or flats
 * for its mode: up a half step from C major is D♭ major, and from C minor is C♯ minor.
 */
export function shiftPitchName(name: string, semitones: number, mode?: KeyMode): string {
  const pitch = (((pitchClassOf(name) + semitones) % 12) + 12) % 12;
  return spellTonic(pitch, mode, pitchNames[pitch]);
}

/**
 * The passage as played with every string retuned by the same number of semitones. Strings and frets stay as
 * researched, so the shapes are unchanged, even in tunings like drop D or DADGAD. The note names, the sound, and
 * the key move with the tuning. Nothing else changes, and a shift of 0 returns the passage itself.
 */
export function shiftPassage(passage: Passage, semitones: number): Passage {
  if (semitones === 0) return passage;
  const tuning = passage.tuning.map(({ midi }) => ({ name: pitchNames[(midi + semitones) % 12], midi: midi + semitones }));
  const notes = passage.notes.map(note => {
    const midi = tuning[note.string].midi + note.fret;
    return {
      ...note,
      pitch: pitchNames[midi % 12],
      octave: Math.floor(midi / 12) - 1,
      frequency: 440 * 2 ** ((midi - 69) / 12),
    };
  });
  const keys = passage.keys.map(key => {
    if (key.tonic === null) return key;
    const tonic = shiftPitchName(key.tonic, semitones, key.mode);
    return { ...key, tonic, label: keyLabel(tonic, key.mode) };
  });
  return { ...passage, tuning, notes, keys };
}

/** The lowest and highest shifts the passage allows: at most six semitones, within the Parser's pitch range. */
export function shiftLimits(passage: Passage): [low: number, high: number] {
  const pitches = passage.tuning.map(({ midi }) => midi);
  return [
    Math.max(-maxTuningShift, -Math.min(...pitches)),
    Math.min(maxTuningShift, 127 - passage.fretCount - Math.max(...pitches)),
  ];
}

/** "+1 semitone", "−2 semitones", or "Recorded tuning". */
export function describeShift(semitones: number): string {
  if (semitones === 0) return "Recorded tuning";
  const size = Math.abs(semitones);
  return `${semitones > 0 ? "+" : "−"}${size} semitone${size === 1 ? "" : "s"}`;
}

/** String names from the lowest string to the highest, as a player reads a tuning: "E♭ A♭ D♭ G♭". */
export function tuningNames(tuning: readonly { name: string; midi: number }[]): string {
  return [...spellTuning(tuning)].reverse().map(string => string.name).join(" ");
}

// The tuning the player chose for each animation this session. Like the metronome options, it's a playing
// preference, not part of the music: nothing is written to the score or saved, and each session starts with the
// recorded tuning.
const sessionShifts = new Map<string, number>();

export function loadTuningShift(key: string): number {
  return sessionShifts.get(key) ?? 0;
}

export function saveTuningShift(key: string, semitones: number): void {
  if (semitones === 0) sessionShifts.delete(key);
  else sessionShifts.set(key, semitones);
}
