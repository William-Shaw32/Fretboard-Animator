import { decodeScoreJson } from "./score-json.js";

interface TunedString {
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

export interface Passage extends Score {
  barDuration: number;
  duration: number;
  notes: TimedNote[];
  sections: SectionMarker[];
}

const pitchNames = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"];
const passageKeys = new Set([
  "schemaVersion", "title", "artist", "performer", "instrument", "section", "recordingRange",
  "fretCount", "tuning", "bpm", "beatsPerBar", "ticksPerBeat", "bars",
]);
const passageV2Keys = new Set([...passageKeys, "sections"]);
const tuningKeys = new Set(["name", "midi"]);
const sectionKeys = new Set(["label", "startTick"]);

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

function readSections(input: Record<string, unknown>, totalTicks: number, tickDuration: number): SectionMarker[] {
  if (!Object.hasOwn(input, "sections")) return [];
  if (!Array.isArray(input.sections)) throw new Error("sections must be an array of section markers.");

  let previousTick = -1;
  return input.sections.map((item: unknown, index): SectionMarker => {
    const field = `sections[${index}]`;
    if (!object(item)) throw new Error(`${field} must be a section marker object.`);
    checkKeys(item, sectionKeys, field);
    const label = displayString(item, "label", `${field}.label`);
    const { startTick } = item;
    if (!Object.hasOwn(item, "startTick") || !integer(startTick, 0, totalTicks - 1)) {
      throw new Error(`${field}.startTick must be an integer from 0 through ${totalTicks - 1}.`);
    }
    if (startTick <= previousTick) {
      throw new Error(`${field}.startTick must be greater than the previous section's start tick.`);
    }
    previousTick = startTick;
    return { label, startTick, startSeconds: startTick * tickDuration };
  });
}

export function readPassageJson(source: string): Passage {
  return readPassage(decodeScoreJson(source));
}

export function readPassage(input: unknown): Passage {
  if (!object(input) || !Object.hasOwn(input, "schemaVersion") || (input.schemaVersion !== 1 && input.schemaVersion !== 2)) {
    throw new Error("Unsupported animation format. schemaVersion must be 1 or 2.");
  }
  checkKeys(input, input.schemaVersion === 2 ? passageV2Keys : passageKeys, "Animation");
  const title = displayString(input, "title");
  const artist = displayString(input, "artist");
  const performer = Object.hasOwn(input, "performer") ? displayString(input, "performer") : undefined;
  const instrument = displayString(input, "instrument");
  const section = displayString(input, "section");
  const recordingRange = Object.hasOwn(input, "recordingRange") ? displayString(input, "recordingRange") : undefined;
  const { fretCount, tuning: rawTuning, bpm, beatsPerBar, ticksPerBeat, bars } = input;

  if (!integer(fretCount, 1, 36)) throw new Error("fretCount must be an integer from 1 through 36.");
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

  if (typeof bpm !== "number" || !Number.isFinite(bpm) || bpm <= 0) {
    throw new Error("bpm must be a finite positive number.");
  }
  if (!integer(beatsPerBar, 1)) throw new Error("beatsPerBar must be a positive safe integer.");
  if (!integer(ticksPerBeat, 1)) throw new Error("ticksPerBeat must be a positive safe integer.");
  if (!Array.isArray(bars) || bars.length === 0) throw new Error("bars must contain at least one measure.");

  const ticksPerBar = beatsPerBar * ticksPerBeat;
  if (!Number.isSafeInteger(ticksPerBar)) throw new Error("The tick count per measure exceeds the safe integer range.");
  const totalTicks = bars.length * ticksPerBar;
  if (!Number.isSafeInteger(totalTicks)) {
    throw new Error("The total tick count exceeds the safe integer range.");
  }

  const tickDuration = 60 / bpm / ticksPerBeat;
  const barDuration = ticksPerBar * tickDuration;
  const duration = bars.length * barDuration;
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new Error("The calculated animation duration must be finite and positive.");
  }
  const maxFret = fretCount;

  function readBar(rawBar: unknown, index: number): ScoreNote[] {
    if (!Array.isArray(rawBar)) throw new Error(`Measure ${index + 1} must be an array of note tuples.`);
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
  const sections = readSections(input, totalTicks, tickDuration);
  const notes = measures.flatMap((bar, index) => bar.map(([onset, length, string, fret]) => {
    const midi = tuning[string].midi + fret;
    const startTick = index * ticksPerBar + onset;
    return {
      start: startTick * tickDuration,
      end: Math.min(duration, (startTick + length) * tickDuration),
      string,
      fret,
      pitch: pitchNames[midi % pitchNames.length],
      octave: Math.floor(midi / 12) - 1,
      frequency: 440 * 2 ** ((midi - 69) / 12),
      downbeat: onset === 0
    };
  }));

  return { title, artist, performer, instrument, section, recordingRange, fretCount, tuning, bpm,
    beatsPerBar, ticksPerBeat, bars: measures, barDuration, duration, notes, sections };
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
