// Compares a candidate animation with the evidence table it was converted from. See docs/research-guide.md.
import { readFileSync } from "node:fs";
import type { Passage } from "./renderer/score.js" with { "resolution-mode": "import" };

const usage = "Expected: research:check -- <animation.json> <evidence.txt>";
const tempoHeader = /^@tempo (\d+(?:\.\d+)?) ([1-9]\d*)\/([1-9]\d*) ([1-9]\d*)\/([1-9]\d*)$/;
const tempoExample = "@tempo 98 1/4 4/4";
const names = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
const letters: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const accidentals: Record<string, number> = { "#": 1, b: -1, "": 0 };

/** Spells a MIDI note in ASCII, such as F#3, so the output reads correctly in any console. */
export function spell(midi: number): string {
  return names[midi % 12] + (Math.floor(midi / 12) - 1);
}

function toMidi(text: string): number {
  const match = /^([A-G])([#b]?)(-?\d+)$/.exec(text);
  return match ? 12 * (Number(match[3]) + 1) + letters[match[1]] + accidentals[match[2]] : NaN;
}

interface EvidenceRow {
  where: string;
  bar: number;
  onset: number;
  length: number;
  rest: boolean;
  string: number;
  fret: number;
  pitch?: string;
}

/**
 * Checks the evidenced tempo and bar length, then compares the evidence rows with the passage's attacks.
 * The first meaningful line is `@tempo BPM beat-unit meter`. Event rows are in units of that tempo beat.
 * Returns the problems found; an empty list means the passage matches.
 */
export function checkEvidence(passage: Passage, evidenceText: string): string[] {
  const [header, ...eventLines] = evidenceText.split(/\r?\n/)
    .map((text, index) => ({ line: index + 1, cols: text.trim().split(/\s+/) }))
    .filter(({ cols }) => cols[0] && !cols[0].startsWith("#"));
  if (header?.cols[0] !== "@tempo") {
    return [`Start the evidence file with an @tempo header, for example ${tempoExample}.`];
  }
  const duplicateHeader = eventLines.find(({ cols }) => cols[0] === "@tempo");
  if (duplicateHeader) return [`evidence line ${duplicateHeader.line}: only one @tempo header is allowed.`];

  const where = `evidence line ${header.line}`;
  const tempo = tempoHeader.exec(header.cols.join(" "));
  const bpm = Number(tempo?.[1]);
  if (!tempo || !Number.isFinite(bpm) || bpm <= 0) {
    return [`${where}: @tempo requires a positive decimal BPM, a beat-unit fraction, and a meter, for example ${tempoExample}.`];
  }
  const [, , beatNumerator, beatDenominator, meterNumerator, meterDenominator] = tempo;
  const barLength = BigInt(meterNumerator) * BigInt(beatDenominator);
  const beatLength = BigInt(meterDenominator) * BigInt(beatNumerator);
  const meter = `${meterNumerator}/${meterDenominator}`;
  const beatUnit = `${beatNumerator}/${beatDenominator}`;
  if (barLength % beatLength !== 0n) {
    return [`${where}: ${meter} does not contain a whole number of ${beatUnit} tempo beats per bar. Choose a beat unit that divides the bar and convert the BPM to that unit.`];
  }

  const tpb = passage.ticksPerBeat;
  const problems: string[] = [];
  if (bpm !== passage.bpm) problems.push(`${where}: ${bpm} BPM from the evidence, JSON has ${passage.bpm} BPM.`);
  const expectedBeatsPerBar = barLength / beatLength;
  if (expectedBeatsPerBar !== BigInt(passage.beatsPerBar)) {
    problems.push(`${where}: ${meter} and a ${beatUnit} beat imply ${expectedBeatsPerBar} beats per bar, JSON has ${passage.beatsPerBar}.`);
  }
  const toTicks = (text: string | undefined, where: string): number => {
    const [n, d = 1] = String(text).split("/").map(Number);
    const ticks = (n / d) * tpb;
    if (!(Math.abs(ticks - Math.round(ticks)) < 1e-9)) problems.push(`${where}: "${text}" beats is not on the ${tpb}-tick grid`);
    return Math.round(ticks);
  };

  const sectionLines = eventLines.filter(({ cols }) => cols[0] === "@section");
  const evidence: EvidenceRow[] = eventLines.filter(({ cols }) => cols[0] !== "@section")
    .map(({ line, cols: [bar, offset, length, string, fret, pitch] }) => {
      const where = `evidence line ${line}`;
      return { where, bar: Number(bar), onset: toTicks(offset, where), length: toTicks(length, where),
        rest: string === "-", string: Number(string), fret: Number(fret), pitch };
    });

  passage.bars.forEach((tuples, index) => {
    const bar = index + 1;
    const rows = evidence.filter((row) => row.bar === bar);
    let cursor = 0;
    for (const row of rows) {
      if (row.onset !== cursor) problems.push(`${row.where}: bar ${bar} is filled to beat ${1 + cursor / tpb}, but this event starts on beat ${1 + row.onset / tpb}`);
      cursor = row.onset + row.length;
    }
    if (cursor !== passage.beatsPerBar * tpb) problems.push(`bar ${bar}: the evidence fills ${cursor / tpb} of ${passage.beatsPerBar} beats`);
    const notes = rows.filter((row) => !row.rest);
    if (notes.length !== tuples.length) problems.push(`bar ${bar}: ${notes.length} attacks in the evidence, ${tuples.length} in the JSON`);
    notes.forEach((row, i) => {
      const want = [row.onset, row.length, row.string, row.fret];
      const got = tuples[i];
      if (!got || want.some((value, k) => value !== got[k])) problems.push(`${row.where}: expected [${want}] in bar ${bar}, JSON has ${got ? `[${got}]` : "nothing"}`);
      const open = passage.tuning[row.string]?.midi;
      if (row.pitch && toMidi(row.pitch) !== open + row.fret) {
        problems.push(`${row.where}: string ${row.string} fret ${row.fret} sounds ${open === undefined ? "nothing" : spell(open + row.fret)}, not ${row.pitch}`);
      }
    });
  });
  const strays = evidence.filter((row) => !(row.bar >= 1 && row.bar <= passage.bars.length));
  if (strays.length) problems.push(`evidence rows for bars the JSON doesn't have: ${strays.map((row) => row.where).join(", ")}`);

  // Section rows: `@section bar offset label`, in the same beat units as event rows. They must match the
  // JSON's markers one for one, in order, because the markers are stored as ticks that are easy to miscount.
  const ticksPerBar = passage.beatsPerBar * tpb;
  const sections = sectionLines.map(({ line, cols: [, bar, offset, ...label] }) => {
    const where = `evidence line ${line}`;
    const barNumber = Number(bar);
    const onset = toTicks(offset, where);
    if (!(Number.isInteger(barNumber) && barNumber >= 1 && barNumber <= passage.bars.length) || !label.length) {
      problems.push(`${where}: @section needs a bar from 1 to ${passage.bars.length}, an offset in beats, and a label, for example @section 36 1/2 Guitar Solo`);
    } else if (!(onset >= 0 && onset < ticksPerBar)) {
      problems.push(`${where}: a section offset must be inside its bar, from 0 up to ${passage.beatsPerBar} beats`);
    }
    return { where, label: label.join(" "), tick: (barNumber - 1) * ticksPerBar + onset };
  });
  if (passage.sections.length && !sections.length) {
    problems.push(`the JSON has ${passage.sections.length} section markers, but the evidence has no @section rows`);
  }
  const normalize = (label: string): string => label.trim().split(/\s+/).join(" ");
  for (let i = 0; sections.length && i < Math.max(sections.length, passage.sections.length); i++) {
    const want = sections[i];
    const got = passage.sections[i];
    const gotText = got ? `"${got.label}" at ${describeTick(got.startTick, ticksPerBar, tpb)}` : "nothing";
    if (!want) problems.push(`JSON section ${i + 1}: ${gotText} has no @section row in the evidence`);
    else if (!got || normalize(got.label) !== want.label || got.startTick !== want.tick) {
      problems.push(`${want.where}: expected section "${want.label}" at ${describeTick(want.tick, ticksPerBar, tpb)}, JSON has ${gotText}`);
    }
  }
  return problems;
}

function describeTick(tick: number, ticksPerBar: number, ticksPerBeat: number): string {
  return `bar ${Math.floor(tick / ticksPerBar) + 1} beat ${1 + (tick % ticksPerBar) / ticksPerBeat} (tick ${tick})`;
}

async function main(): Promise<void> {
  const [scoreFile, evidenceFile, ...extra] = process.argv.slice(2);
  if (!scoreFile || !evidenceFile || extra.length > 0) throw new Error(usage);
  const { readPassageJson } = await import("./renderer/score.js");
  const passage = readPassageJson(readFileSync(scoreFile, "utf8"));
  const problems = checkEvidence(passage, readFileSync(evidenceFile, "utf8"));
  const tpb = passage.ticksPerBeat;

  let n = 0;
  console.log({ bpm: passage.bpm, beatsPerBar: passage.beatsPerBar, ticksPerBeat: tpb, bars: passage.bars.length,
    attacks: passage.notes.length, seconds: +passage.duration.toFixed(3) });
  console.table(passage.bars.flatMap((tuples, index) => tuples.map(([tick, length, string, fret]) => {
    const { start, end } = passage.notes[n++];
    const open = passage.tuning[string].midi;
    return { bar: index + 1, beat: 1 + tick / tpb, tick, length, string: `${string} (${spell(open)})`,
      fret, pitch: spell(open + fret), start: +start.toFixed(3), end: +end.toFixed(3) };
  })));
  if (passage.sections.length) {
    const ticksPerBar = passage.beatsPerBar * tpb;
    console.table(passage.sections.map(({ label, startTick, startSeconds }) => ({ section: label,
      bar: Math.floor(startTick / ticksPerBar) + 1, beat: 1 + (startTick % ticksPerBar) / tpb, tick: startTick, start: +startSeconds.toFixed(3) })));
  }
  console.log(problems.length ? `MISMATCHES:\n${problems.join("\n")}` : "PASS: tempo, beats per bar, attacks, and sections match the evidence.");
  process.exitCode = problems.length ? 1 : 0;
}

if (require.main === module) {
  void main().catch((error: unknown) => {
    console.error(`Fretboard Animator: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
