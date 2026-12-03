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

export interface Passage extends Score {
  barDuration: number;
  duration: number;
  notes: TimedNote[];
}

const pitchNames = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"];

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function integer(value: unknown, min: number, max = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max;
}

export function readPassage(input: unknown): Passage {
  if (!object(input) || input.schemaVersion !== 1) {
    throw new Error("Unsupported animation format.");
  }
  const { title, artist, performer, instrument, section, recordingRange, fretCount,
    tuning, bpm, beatsPerBar, ticksPerBeat, bars } = input;
  if (!text(title) || !text(artist) || !text(instrument) || !text(section) ||
      (performer !== undefined && !text(performer)) || (recordingRange !== undefined && !text(recordingRange))) {
    throw new Error("The animation is missing its title, credits, or section.");
  }
  if (!integer(fretCount, 1, 36) || !Array.isArray(tuning) || tuning.length === 0 ||
      !tuning.every((item): item is TunedString => object(item) && text(item.name) && integer(item.midi, 0, 127 - fretCount))) {
    throw new Error("The animation has an invalid fret count or tuning.");
  }
  if (typeof bpm !== "number" || !Number.isFinite(bpm) || bpm <= 0 ||
      !integer(beatsPerBar, 1) || !integer(ticksPerBeat, 1) || !Array.isArray(bars) || bars.length === 0) {
    throw new Error("The animation has no usable tempo or measures.");
  }

  const ticksPerBar = beatsPerBar * ticksPerBeat;
  const tickDuration = 60 / bpm / ticksPerBeat;
  const barDuration = ticksPerBar * tickDuration;
  const duration = bars.length * barDuration;
  const stringCount = tuning.length;
  const maxFret = fretCount;
  if (!Number.isSafeInteger(ticksPerBar) || !Number.isFinite(duration) || duration <= 0) {
    throw new Error("The animation has an invalid duration.");
  }

  function readBar(rawBar: unknown, index: number): ScoreNote[] {
    if (!Array.isArray(rawBar)) throw new Error(`Measure ${index + 1} is invalid.`);
    let previousEnd = 0;
    return rawBar.map((item: unknown) => {
      if (!Array.isArray(item) || item.length !== 4 ||
          !integer(item[0], previousEnd, ticksPerBar - 1) || !integer(item[1], 1, ticksPerBar - item[0]) ||
          !integer(item[2], 0, stringCount - 1) || !integer(item[3], 0, maxFret)) {
        throw new Error(`Measure ${index + 1} has a note outside the timing, tuning, or fret range.`);
      }
      const [onset, length, string, fret] = item;
      previousEnd = onset + length;
      return [onset, length, string, fret];
    });
  }

  const measures = bars.map(readBar);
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
    beatsPerBar, ticksPerBeat, bars: measures, barDuration, duration, notes };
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
