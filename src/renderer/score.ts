import { decodeScoreJson } from "./score-json.js";
import { createScoreTiming, readBeatUnit, type ScoreMeter, type ScoreTempo, type ScoreTiming } from "./score-timing.js";

export interface TunedString {
  name: string;
  midi: number;
}

type ScoreNote = [onset: number, length: number, string: number, fret: number];

interface Score {
  title: string;
  artist: string;
  performer?: string;
  instrument: string;
  section: string;
  recordingRange?: string;
  fretCount: number;
  tuning: TunedString[];
  bpm: number;
  beatsPerBar: number;
  ticksPerBeat: number;
  bars: ScoreNote[][];
}

export interface TimedNote {
  start: number;
  end: number;
  string: number;
  fret: number;
  pitch: string;
  octave: number;
  frequency: number;
  downbeat: boolean;
}

interface SectionMarker {
  label: string;
  startTick: number;
  startSeconds: number;
}

/** The modes a researched key can name. Omitting the mode means only the tonal center is known. */
export const keyModes = [
  "major", "minor", "dorian", "phrygian", "lydian", "mixolydian", "locrian",
  "phrygian dominant", "harmonic minor", "melodic minor", "blues",
] as const;
export type KeyMode = typeof keyModes[number];

const modeNames: Record<KeyMode, string> = {
  major: "major", minor: "minor", dorian: "Dorian", phrygian: "Phrygian", lydian: "Lydian", mixolydian: "Mixolydian",
  locrian: "Locrian", "phrygian dominant": "Phrygian dominant", "harmonic minor": "harmonic minor",
  "melodic minor": "melodic minor", blues: "(blues)",
};

// A letter with an optional sharp or flat, such as E, F♯, or B♭.
const tonicPattern = /^[A-G][♯♭]?$/u;

interface KeyMarker {
  /** The tonal center, or null where it is unknown. */
  tonic: string | null;
  mode?: KeyMode;
  /** The key as the player shows it, such as "E♭ major", "A Dorian", "E (blues)", or "E". Null where unknown. */
  label: string | null;
  startTick: number;
  startSeconds: number;
}

/** Names a key for display: "E♭ major", "A Dorian", "E (blues)", or just "E" when the mode is open. */
export function keyLabel(tonic: string, mode?: KeyMode): string {
  return mode ? `${tonic} ${modeNames[mode]}` : tonic;
}

export interface Passage extends Score {
  schemaVersion: 1 | 2 | 3;
  timing: ScoreTiming;
  barDuration: number;
  duration: number;
  notes: TimedNote[];
  sections: SectionMarker[];
  keys: KeyMarker[];
}

export const pitchNames = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"];
const sharedPassageKeys = [
  "schemaVersion", "title", "artist", "performer", "instrument", "section", "recordingRange",
  "fretCount", "tuning", "ticksPerBeat", "bars",
];
const passageKeys = new Set([...sharedPassageKeys, "bpm", "beatsPerBar"]);
const passageV2Keys = new Set([...passageKeys, "sections"]);
const passageV3Keys = new Set([...sharedPassageKeys, "timeSignatures", "tempos", "sections", "keys"]);
const tuningKeys = new Set(["name", "midi"]);
const markerKeys = new Set(["label", "startTick"]);
const keyMarkerKeys = new Set(["startTick", "tonic", "mode"]);
const meterKeys = new Set(["bar", "numerator", "denominator", "beatUnit"]);
const tempoKeys = new Set(["startTick", "bpm", "beatUnit"]);

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function integer(value: unknown, min: number, max = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max;
}

function displayString(input: Record<string, unknown>, key: string, field = key): string {
  const value = input[key];
  if (!Object.hasOwn(input, key) || typeof value !== "string" || !value.trim()) {
    throw new Error(`${field} must be a nonblank string.`);
  }
  return value;
}

function checkKeys(input: Record<string, unknown>, allowed: ReadonlySet<string>, label: string): void {
  for (const key of Object.keys(input)) {
    if (!allowed.has(key)) throw new Error(`${label} contains the unknown key ${JSON.stringify(key)}.`);
  }
}

function readSections(input: Record<string, unknown>, timing: ScoreTiming): SectionMarker[] {
  if (!Object.hasOwn(input, "sections")) return [];
  if (!Array.isArray(input.sections)) throw new Error("sections must be an array of section markers.");

  let previousTick = -1;
  return input.sections.map((item: unknown, index): SectionMarker => {
    const field = `sections[${index}]`;
    if (!object(item)) throw new Error(`${field} must be a section marker object.`);
    checkKeys(item, markerKeys, field);
    const label = displayString(item, "label", `${field}.label`);
    const { startTick } = item;
    if (!Object.hasOwn(item, "startTick") || !integer(startTick, 0, timing.totalTicks - 1)) {
      throw new Error(`${field}.startTick must be an integer from 0 through ${timing.totalTicks - 1}.`);
    }
    if (startTick <= previousTick) {
      throw new Error(`${field}.startTick must be greater than the previous section's start tick.`);
    }
    previousTick = startTick;
    return { label, startTick, startSeconds: timing.secondsAtTick(startTick) };
  });
}

function readKeyMarkers(input: Record<string, unknown>, timing: ScoreTiming): KeyMarker[] {
  if (!Object.hasOwn(input, "keys")) return [];
  if (!Array.isArray(input.keys)) throw new Error("keys must be an array of key markers.");

  let previousTick = -1;
  return input.keys.map((item: unknown, index): KeyMarker => {
    const field = `keys[${index}]`;
    if (!object(item)) throw new Error(`${field} must be a key marker object.`);
    checkKeys(item, keyMarkerKeys, field);
    const { tonic, mode } = item;
    if (!Object.hasOwn(item, "tonic") || (tonic !== null && (typeof tonic !== "string" || !tonicPattern.test(tonic)))) {
      throw new Error(`${field}.tonic must be a note name such as "E", "F♯", or "B♭", or null where the key is unknown.`);
    }
    if (Object.hasOwn(item, "mode")) {
      if (tonic === null) throw new Error(`${field} has no tonic, so it can't have a mode.`);
      if (!keyModes.includes(mode as KeyMode)) throw new Error(`${field}.mode must be one of: ${keyModes.join(", ")}.`);
    }
    const { startTick } = item;
    if (!integer(startTick, 0, timing.totalTicks - 1)) {
      throw new Error(`${field}.startTick must be an integer from 0 through ${timing.totalTicks - 1}.`);
    }
    if (startTick <= previousTick) throw new Error(`${field}.startTick must be greater than the previous key's start tick.`);
    previousTick = startTick;
    const marker: KeyMarker = {
      tonic, label: tonic === null ? null : keyLabel(tonic, mode as KeyMode | undefined),
      startTick, startSeconds: timing.secondsAtTick(startTick),
    };
    if (mode !== undefined) marker.mode = mode as KeyMode;
    return marker;
  });
}

function readMeters(value: unknown, barCount: number): ScoreMeter[] {
  if (!Array.isArray(value) || value.length === 0) throw new Error("timeSignatures must contain at least the starting meter.");
  let previousBar = 0;
  return value.map((item: unknown, index) => {
    const field = `timeSignatures[${index}]`;
    if (!object(item)) throw new Error(`${field} must be a time signature object.`);
    checkKeys(item, meterKeys, field);
    const { bar, numerator, denominator, beatUnit } = item;
    if (!integer(bar, 1, barCount)) throw new Error(`${field}.bar must select a measure from 1 through ${barCount}.`);
    if (index === 0 && bar !== 1) throw new Error("The first time signature must start at bar 1.");
    if (bar <= previousBar) throw new Error(`${field}.bar must be greater than the previous time signature's bar.`);
    if (!integer(numerator, 1) || !integer(denominator, 1)) {
      throw new Error(`${field} needs a positive safe-integer numerator and denominator.`);
    }
    const [beatNumerator, beatDenominator] = readBeatUnit(beatUnit, `${field}.beatUnit`);
    const barLength = BigInt(numerator) * BigInt(beatDenominator);
    const beatLength = BigInt(denominator) * BigInt(beatNumerator);
    if (barLength % beatLength !== 0n) throw new Error(`${field}.beatUnit must divide the measure into whole beats.`);
    const beatsPerBar = Number(barLength / beatLength);
    if (!Number.isSafeInteger(beatsPerBar)) throw new Error(`${field} exceeds the safe beat count per measure.`);
    previousBar = bar;
    return { bar, numerator, denominator, beatUnit: beatUnit as string, beatsPerBar };
  });
}

function readBpm(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new Error(`${field} must be a finite positive number.`);
  }
  return value;
}

/** The fastest tempo a v3 score may state, in its own beat unit. */
export const maxV3Bpm = 300;

function readTempos(value: unknown): ScoreTempo[] {
  if (!Array.isArray(value) || value.length === 0) throw new Error("tempos must contain at least the starting tempo.");
  let previousTick = -1;
  return value.map((item: unknown, index) => {
    const field = `tempos[${index}]`;
    if (!object(item)) throw new Error(`${field} must be a tempo object.`);
    checkKeys(item, tempoKeys, field);
    const { startTick, beatUnit } = item;
    if (!integer(startTick, 0)) throw new Error(`${field}.startTick must be a nonnegative safe integer.`);
    if (index === 0 && startTick !== 0) throw new Error("The first tempo must start at tick 0.");
    if (startTick <= previousTick) throw new Error(`${field}.startTick must be greater than the previous tempo's start tick.`);
    readBeatUnit(beatUnit, `${field}.beatUnit`);
    previousTick = startTick;
    const bpm = readBpm(item.bpm, `${field}.bpm`);
    if (bpm > maxV3Bpm) throw new Error(`${field}.bpm must be at most ${maxV3Bpm}. Count a faster pulse in a longer beatUnit.`);
    return { startTick, bpm, beatUnit: beatUnit as string };
  });
}

export function readPassageJson(source: string): Passage {
  return readPassage(decodeScoreJson(source));
}

export function readPassage(input: unknown): Passage {
  if (!object(input) || !Object.hasOwn(input, "schemaVersion")) {
    throw new Error("Unsupported animation format. schemaVersion must be 1, 2, or 3.");
  }
  const { schemaVersion } = input;
  if (schemaVersion !== 1 && schemaVersion !== 2 && schemaVersion !== 3) {
    throw new Error("Unsupported animation format. schemaVersion must be 1, 2, or 3.");
  }
  checkKeys(input, [passageKeys, passageV2Keys, passageV3Keys][schemaVersion - 1], "Animation");
  const title = displayString(input, "title");
  const artist = displayString(input, "artist");
  const performer = Object.hasOwn(input, "performer") ? displayString(input, "performer") : undefined;
  const instrument = displayString(input, "instrument");
  const section = displayString(input, "section");
  const recordingRange = Object.hasOwn(input, "recordingRange") ? displayString(input, "recordingRange") : undefined;
  const { fretCount, tuning: rawTuning, ticksPerBeat, bars } = input;

  if (!integer(fretCount, 1, 36)) throw new Error("fretCount must be an integer from 1 through 36.");
  const maxFret = fretCount;
  if (!Array.isArray(rawTuning) || rawTuning.length === 0) {
    throw new Error("tuning must contain at least one string object.");
  }
  const maxOpenPitch = 127 - fretCount;
  const tuning = rawTuning.map((item: unknown, index): TunedString => {
    const label = `tuning[${index}]`;
    if (!object(item)) throw new Error(`${label} must be a string object.`);
    checkKeys(item, tuningKeys, label);
    const { name, midi } = item;
    if (!integer(midi, 0, maxOpenPitch)) {
      throw new Error(`${label}.midi must be an integer from 0 through ${maxOpenPitch}.`);
    }
    const pitch = pitchNames[midi % pitchNames.length];
    if (name !== pitch) throw new Error(`${label}.name must be ${pitch} for MIDI pitch ${midi}.`);
    return { name, midi };
  });

  if (!integer(ticksPerBeat, 1)) throw new Error("ticksPerBeat must be a positive safe integer.");
  if (!Array.isArray(bars) || bars.length === 0) throw new Error("bars must contain at least one measure.");

  let timing: ScoreTiming;
  if (schemaVersion === 3) {
    timing = createScoreTiming(bars.length, ticksPerBeat, readMeters(input.timeSignatures, bars.length), readTempos(input.tempos));
  } else {
    const { beatsPerBar } = input;
    if (!integer(beatsPerBar, 1)) throw new Error("beatsPerBar must be a positive safe integer.");
    timing = createScoreTiming(bars.length, ticksPerBeat, [{ bar: 1, beatsPerBar }], [{ startTick: 0, bpm: readBpm(input.bpm, "bpm") }]);
  }
  const { duration } = timing;

  function readBar(rawBar: unknown, index: number): ScoreNote[] {
    if (!Array.isArray(rawBar)) throw new Error(`Measure ${index + 1} must be an array of note tuples.`);
    const { startTick, endTick } = timing.bars[index];
    const ticksPerBar = endTick - startTick;
    let previousEnd = 0;
    return rawBar.map((item: unknown, noteIndex): ScoreNote => {
      const label = `Measure ${index + 1}, note ${noteIndex + 1}`;
      if (!Array.isArray(item) || item.length !== 4) throw new Error(`${label} must have exactly four integers.`);
      const [onset, length, string, fret] = item;
      if (!integer(onset, 0, ticksPerBar - 1)) throw new Error(`${label} has a starting tick outside its measure.`);
      if (onset < previousEnd) throw new Error(`${label} overlaps an earlier note or is out of order.`);
      if (!integer(length, 1, ticksPerBar - onset)) throw new Error(`${label} has a duration outside its measure.`);
      if (!integer(string, 0, tuning.length - 1)) throw new Error(`${label} selects a string outside the tuning.`);
      if (!integer(fret, 0, maxFret)) throw new Error(`${label} selects a fret outside the fretboard.`);
      previousEnd = onset + length;
      return [onset, length, string, fret];
    });
  }

  const measures = bars.map(readBar);
  const sections = readSections(input, timing);
  const keys = readKeyMarkers(input, timing);
  const notes = measures.flatMap((bar, index) => bar.map(([onset, length, string, fret]) => {
    const midi = tuning[string].midi + fret;
    const startTick = timing.bars[index].startTick + onset;
    return {
      start: timing.secondsAtTick(startTick),
      end: timing.secondsAtTick(startTick + length),
      string,
      fret,
      pitch: pitchNames[midi % pitchNames.length],
      octave: Math.floor(midi / 12) - 1,
      frequency: 440 * 2 ** ((midi - 69) / 12),
      downbeat: onset === 0
    };
  }));

  const { beatsPerBar, endSeconds: barDuration } = timing.bars[0];
  const { bpm } = timing.tempos[0];
  return { schemaVersion, title, artist, performer, instrument, section, recordingRange, fretCount, tuning, bpm,
    beatsPerBar, ticksPerBeat, bars: measures, barDuration, duration, timing, notes, sections, keys };
}

/** Returns the key marker in force at the playhead, including a marker that clears the key. */
export function keyMarkerAt(passage: Passage, position: number): KeyMarker | undefined {
  const { keys } = passage;
  let start = 0;
  let end = keys.length;
  while (start < end) {
    const index = Math.floor((start + end) / 2);
    if (keys[index].startSeconds <= position) start = index + 1;
    else end = index;
  }
  return keys[start - 1];
}

/** Returns the researched label in force at the playhead, including when playback stops at the end. */
export function keyAt(passage: Passage, position: number): string | undefined {
  return keyMarkerAt(passage, position)?.label ?? undefined;
}

export function noteAt(passage: Passage, position: number): TimedNote | undefined {
  if (position < 0 || position >= passage.duration) return undefined;
  let start = 0;
  let end = passage.notes.length;
  while (start < end) {
    const index = Math.floor((start + end) / 2);
    if (passage.notes[index].start <= position) start = index + 1;
    else end = index;
  }
  const note = passage.notes[start - 1];
  return note && position < note.end ? note : undefined;
}
